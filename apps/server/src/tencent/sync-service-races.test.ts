import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import type { TencentBoardEntry, TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { createTencentAnimeService, type TencentAnimeService } from "./service";

let directory = "";
const handles: DatabaseHandle[] = [];
const services: TencentAnimeService[] = [];
let release = () => {};
afterEach(async () => {
  release();
  for (const service of services.splice(0)) await service.close();
  for (const handle of handles.splice(0)) handle.close();
  if (directory) {
    if (dirname(directory) !== tmpdir()) throw new Error("unsafe_test_cleanup");
    rmSync(directory, { recursive: true, force: true });
  }
});

function setup() {
  directory = mkdtempSync(join(tmpdir(), "tencent-service-race-"));
  const a = createDatabase(join(directory, "app.db"));
  const b = createDatabase(join(directory, "app.db"));
  handles.push(a, b);
  const entry = (id: string): TencentBoardEntry => ({ id, title: id, rank: 1, posterUrl: null, year: 2026 });
  const detail = async (id: string): Promise<TencentWorkDetails> => ({
    ...entry(id),
    overview: "",
    tmdbId: null,
    releaseState: "upcoming",
    episodes: [],
    episodesComplete: false,
    totalEpisodes: null,
    updateText: null,
  });
  let now = Date.parse("2026-11-29T00:00:00Z");
  const firstBoard = vi.fn(
    () =>
      new Promise<TencentBoardEntry[]>((resolve) => {
        release = () => resolve([entry("old-work")]);
      }),
  );
  const secondBoard = vi.fn(async () => [entry("fresh-work")]);
  const first = createTencentAnimeService({
    database: a.db,
    now: () => now,
    source: { fetchBoard: firstBoard, fetchWork: detail },
  });
  const second = createTencentAnimeService({
    database: b.db,
    now: () => now,
    source: { fetchBoard: secondBoard, fetchWork: detail },
  });
  services.push(first, second);
  return {
    first,
    second,
    firstBoard,
    secondBoard,
    advance(ms: number) {
      now += ms;
    },
  };
}

it("coalesces across actual service connections and stops publishing after another connection pauses sync", async () => {
  const { first, second, secondBoard } = setup();
  const pending = first.sync();
  expect(second.catalog()).toMatchObject({ syncing: true, sync: { phase: "boards" } });
  await second.sync({ force: true });
  expect(secondBoard).not.toHaveBeenCalled();
  second.updateSettings({ enabled: false, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 30 });
  release();
  await pending;
  expect(first.catalog().items).toHaveLength(0);
  expect(second.catalog().sync?.interrupted).toBe(true);
  expect(second.catalog().syncing).toBe(false);
});

it("recovers an expired service lease and rejects the old process's late source result", async () => {
  const { first, second, advance } = setup();
  const pending = first.sync();
  advance(90_001);
  await second.sync({ force: true });
  release();
  await pending;
  expect(second.catalog().items.map((item) => item.id)).toEqual(["fresh-work"]);
  expect(second.catalog()).toMatchObject({
    syncing: false,
    sync: { phase: "idle", interrupted: false, processed: 1, total: 1 },
  });
});
