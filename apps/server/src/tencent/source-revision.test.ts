import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryItems, libraryEpisodes, mediaRoots } from "@emby-task-center/database/schema";
import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { createTencentSource } from "./source";
import { createTencentAnimeService } from "./service";
import { createTencentStore } from "./store";

const handles: DatabaseHandle[] = [];
let folder = "";
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
  if (folder) {
    if (dirname(folder) !== tmpdir()) throw new Error("unsafe_test_cleanup");
    rmSync(folder, { recursive: true, force: true });
    folder = "";
  }
});
const details: TencentWorkDetails = {
  id: "revision001",
  title: "升级重验动画",
  year: 2026,
  posterUrl: null,
  overview: "",
  tmdbId: null,
  releaseState: "released",
  totalEpisodes: 1,
  episodesComplete: true,
  updateText: "全1集",
  episodes: [{ id: "video001", title: "第1集", number: 1, access: "vip", availableAt: null }],
};

async function setup(revision?: string) {
  folder = mkdtempSync(join(tmpdir(), "tencent-revision-"));
  const path = join(folder, "catalog.sqlite");
  const open = () => {
    const handle = createDatabase(path);
    handles.push(handle);
    return handle;
  };
  const db = open();
  let clock = Date.parse("2026-11-29T08:00:00Z");
  const at = new Date(clock).toISOString();
  const root = db.db
    .insert(mediaRoots)
    .values({
      name: "动漫",
      containerPath: "emby:anime",
      mediaType: "tv",
      lastScanStatus: "completed",
      lastScannedAt: at,
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
  const item = db.db
    .insert(libraryItems)
    .values({
      mediaRootId: root.id,
      embyItemId: "episode001",
      embySeriesId: "series001",
      sourceTitle: details.title,
      sourceYear: 2026,
      relativePath: "episode001",
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
  db.db
    .insert(libraryEpisodes)
    .values({ libraryItemId: item.id, parsedSeason: 1, episodeNumber: 1, numberingMode: "seasonal", createdAt: at })
    .run();
  const source = (version?: string) => ({
    revision: version,
    fetchBoard: vi.fn(async () => [{ id: details.id, title: details.title, year: 2026, posterUrl: null, rank: 1 }]),
    fetchWork: vi.fn(async () => structuredClone(details)),
  });
  const start = (version?: string, handle = db) => {
    const upstream = source(version);
    return {
      source: upstream,
      service: createTencentAnimeService({ database: handle.db, source: upstream, now: () => clock }),
    };
  };
  const initial = start(revision);
  initial.service.updateSettings({
    enabled: true,
    boardIntervalMinutes: 30,
    detailIntervalMinutes: 15,
    graceMinutes: 0,
  });
  await initial.service.sync();
  return {
    db,
    open,
    initial,
    start,
    advance: (minutes: number) => {
      clock += minutes * 60_000;
    },
  };
}

describe("Tencent source protocol revision upgrades", () => {
  it("publishes a fixed production revision without requiring an HTTP request", () => {
    expect(createTencentSource().revision).toBe("6");
  });
  it.each([undefined, "1", "5"])(
    "revalidates old revision %s once, preserving manual mapping and historical metadata",
    async (revision) => {
      const { db, initial, start } = await setup(revision);
      const candidate = initial.service.candidates()[0];
      initial.service.setMatch(details.id, {
        mode: "manual",
        libraryItemId: candidate.libraryItemId,
        season: 1,
        episodeOffset: 0,
      });
      const before = createTencentStore(db.db).get(details.id)!;
      expect(initial.service.catalog().items[0].availability.status).toBe("available");
      const upgraded = start("2");
      expect(upgraded.service.catalog().items[0].availability.status).toBe("unknown");
      expect(upgraded.service.catalog().items[0].detailError).toContain("等待重新验证");
      expect(upgraded.service.catalog().boards.every((board) => board.error?.includes("等待重新验证"))).toBe(true);
      await upgraded.service.sync();
      expect(upgraded.source.fetchWork).toHaveBeenCalledTimes(1);
      expect(upgraded.source.fetchBoard).toHaveBeenCalledTimes(4);
      expect(upgraded.service.catalog().items[0].availability.status).toBe("available");
      const after = createTencentStore(db.db).get(details.id)!;
      expect(after.sourceRevision).toBe("2");
      expect(after.binding).toEqual(before.binding);
      expect(after.firstSeenAt).toBe(before.firstSeenAt);
      expect(after.episodeFirstSeen).toEqual(before.episodeFirstSeen);
      expect(upgraded.service.catalog().boards.every((board) => board.sourceRevision === "2")).toBe(true);
      await upgraded.service.sync();
      expect(upgraded.source.fetchWork).toHaveBeenCalledTimes(1);
      expect(upgraded.source.fetchBoard).toHaveBeenCalledTimes(4);
    },
  );
  it("records a failed upgraded attempt and honors backoff across file database reopen", async () => {
    const { db, open, start, advance } = await setup("1");
    const before = createTencentStore(db.db).get(details.id)!;
    const upgraded = start("2");
    upgraded.source.fetchWork.mockRejectedValue(new Error("new parser unavailable"));
    upgraded.source.fetchBoard.mockRejectedValue(new Error("new board unavailable"));
    await upgraded.service.sync();
    expect(createTencentStore(db.db).get(details.id)!.sourceRevision).toBe("2");
    expect(createTencentStore(db.db).get(details.id)!.details).toEqual(before.details);
    expect(upgraded.service.catalog().items[0].availability.status).toBe("unknown");
    advance(1);
    await upgraded.service.sync();
    expect(upgraded.source.fetchWork).toHaveBeenCalledTimes(1);
    expect(upgraded.source.fetchBoard).toHaveBeenCalledTimes(4);
    const reopened = start("2", open());
    await reopened.service.sync();
    expect(reopened.source.fetchWork).not.toHaveBeenCalled();
    expect(reopened.source.fetchBoard).not.toHaveBeenCalled();
    expect(
      reopened.service.catalog().boards.every((board) => board.sourceRevision === "2" && board.lastSuccessAt),
    ).toBe(true);
    expect(reopened.service.catalog().items[0].ranks.every((rank) => rank.current)).toBe(true);
  });
  it("revalidates partial results once and then retains normal failure backoff", async () => {
    const { db, start } = await setup("1");
    const upgraded = start("2");
    upgraded.source.fetchWork.mockResolvedValue({
      ...details,
      episodesComplete: false,
      directoryWarning: "new protocol partial",
    });
    await upgraded.service.sync();
    expect(upgraded.service.catalog().items[0].availability.status).toBe("unknown");
    expect(createTencentStore(db.db).get(details.id)!.sourceRevision).toBe("2");
    await upgraded.service.sync();
    expect(upgraded.source.fetchWork).toHaveBeenCalledTimes(1);
  });
  it("leaves sources without revisions compatible with existing interval scheduling", async () => {
    const { start, advance } = await setup();
    const same = start();
    expect(same.service.catalog().items[0].availability.status).toBe("available");
    await same.service.sync();
    expect(same.source.fetchWork).not.toHaveBeenCalled();
    advance(15);
    await same.service.sync();
    expect(same.source.fetchWork).toHaveBeenCalledTimes(1);
  });
  it("revalidates archived or backed-off old records instead of waiting a full old interval", async () => {
    const { db, start } = await setup("1");
    const store = createTencentStore(db.db);
    const old = store.get(details.id)!;
    old.ranks.forEach((rank) => {
      rank.current = false;
    });
    old.detailError = "old protocol failure";
    old.detailFailures = 4;
    store.write(old);
    const upgraded = start("2");
    await upgraded.service.sync();
    expect(upgraded.source.fetchWork).toHaveBeenCalledTimes(1);
    expect(store.get(details.id)!.sourceRevision).toBe("2");
  });
});
