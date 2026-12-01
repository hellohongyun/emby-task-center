import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { tencentAnimeWorks } from "@emby-task-center/database/schema";
import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import type { EmbyClient } from "../integrations/emby-client";
import { createEmbyScan } from "../library/emby-scanner";
import { createLibraryService } from "../library/service";
import { createTencentAnimeService } from "./service";
import { createTencentStore } from "./store";

let folder: string;
const handles: DatabaseHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
  if (folder) {
    if (dirname(folder) !== tmpdir()) throw new Error("unsafe_test_cleanup");
    rmSync(folder, { recursive: true, force: true });
  }
});
const details: TencentWorkDetails = {
  id: "persist001",
  title: "跨季持久化",
  year: 2026,
  posterUrl: null,
  overview: "",
  tmdbId: null,
  releaseState: "released",
  episodesComplete: true,
  totalEpisodes: 3,
  updateText: null,
  episodes: [1, 2, 3].map((number) => ({
    id: `vid${number}`,
    number,
    title: String(number),
    access: "vip",
    availableAt: null,
  })),
};
async function setup() {
  folder = mkdtempSync(join(tmpdir(), "tencent-mapping-"));
  const path = join(folder, "catalog.sqlite");
  const open = () => {
    const handle = createDatabase(path);
    handles.push(handle);
    return handle;
  };
  const a = open();
  const emby = {
    configured: true,
    listLibraryItems: async () => [{ id: "stable-series", name: details.title, year: 2026, type: "tv" }],
    listItemEpisodes: async () => [
      { id: "season1ep1", seasonNumber: 1, episodeNumber: 1 },
      { id: "season2ep1", seasonNumber: 2, episodeNumber: 1 },
    ],
  } as unknown as EmbyClient;
  const library = createLibraryService(
    [{ id: "anime", name: "动漫", mediaType: "tv", path: "emby:anime" }],
    createEmbyScan(emby),
    a.db,
  );
  await library.scanEnabledRoots();
  const source = {
    fetchBoard: async () => [{ id: details.id, title: details.title, year: 2026, posterUrl: null, rank: 1 }],
    fetchWork: async () => structuredClone(details),
  };
  const first = createTencentAnimeService({ database: a.db, source });
  first.updateSettings({ enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 });
  await first.sync();
  const b = open();
  const second = createTencentAnimeService({ database: b.db, source });
  return { a, b, first, second, open };
}

describe("Tencent mapping file persistence and cross-connection updates", () => {
  it("preserves range binding through stale detail writes, chart updates and reopening SQLite", async () => {
    const { a, first, second, open } = await setup();
    const candidate = second.candidates()[0];
    const storeA = createTencentStore(a.db);
    for (let round = 0; round < 10; round++) {
      const stale = storeA.works()[0];
      second.setMatch(details.id, {
        mode: "manual",
        episodeOffset: 0,
        segments: [
          { libraryItemId: candidate.libraryItemId, season: 1, sourceStart: 1, sourceEnd: 1, episodeOffset: 0 },
          { libraryItemId: candidate.libraryItemId, season: 2, sourceStart: 2, sourceEnd: null, episodeOffset: -1 },
        ],
      });
      storeA.boardSuccess(
        "hot",
        [{ id: details.id, title: details.title, year: 2026, posterUrl: null, rank: round + 1 }],
        "2026-11-29T00:00:00Z",
      );
      storeA.detailFailure(stale, "2026-11-29T00:01:00Z", "intermittent source failure");
      storeA.detailSuccess(stale, structuredClone(details), new Date().toISOString());
      expect(storeA.works()[0].binding.segments?.map((segment) => segment.season)).toEqual([1, 2]);
    }
    const reopened = open();
    const saved = createTencentStore(reopened.db).works()[0];
    expect(
      saved.binding.segments?.every((segment) => segment.embyItemId === "stable-series" && segment.rootId != null),
    ).toBe(true);
    expect(saved.ranks.find((rank) => rank.board === "hot")?.rank).toBe(10);
    expect(first.catalog().items[0].availability.missingEpisodes.map((episode) => episode.number)).toEqual([3]);
  });
  it("reads and upgrades old single-season JSON without erasing unrelated work metadata", async () => {
    const { a, second, open } = await setup();
    const store = createTencentStore(a.db);
    const work = store.works()[0];
    const candidate = second.candidates()[0];
    work.binding = {
      mode: "manual",
      libraryItemId: candidate.libraryItemId,
      season: 2,
      episodeOffset: -1,
      embyItemId: "stable-series",
    };
    a.db
      .update(tencentAnimeWorks)
      .set({ payload: JSON.stringify(work) })
      .where(eq(tencentAnimeWorks.id, details.id))
      .run();
    expect(second.catalog().items[0].match).toMatchObject({ mode: "manual", season: 2, state: "matched" });
    second.setMatch(details.id, {
      mode: "manual",
      episodeOffset: 0,
      segments: [
        { libraryItemId: candidate.libraryItemId, season: 1, sourceStart: 1, sourceEnd: 1, episodeOffset: 0 },
        { libraryItemId: candidate.libraryItemId, season: 2, sourceStart: 2, sourceEnd: null, episodeOffset: -1 },
      ],
    });
    const saved = createTencentStore(open().db).works()[0];
    expect(saved.binding.segments).toHaveLength(2);
    expect(saved.firstSeenAt).toBe(work.firstSeenAt);
    expect(saved.episodeFirstSeen).toEqual(work.episodeFirstSeen);
    expect(saved.details).toEqual(work.details);
    expect(saved.ranks).toEqual(work.ranks);
  });
});
