import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryItems, libraryEpisodes, mediaRoots } from "@emby-task-center/database/schema";
import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { createTencentAnimeService } from "./service";
import { createTencentStore } from "./store";

const work: TencentWorkDetails = {
  id: "anime001",
  title: "测试动画",
  year: 2026,
  posterUrl: null,
  overview: "",
  tmdbId: null,
  releaseState: "released",
  episodesComplete: true,
  totalEpisodes: 20,
  updateText: null,
  episodes: [1, 2, 3].map((number) => ({
    id: `vid${number}`,
    number,
    title: `第${number}集`,
    access: number === 3 ? "paid" : "vip",
    availableAt: null,
  })),
};
let db: DatabaseHandle;
afterEach(() => db?.close());
function setup() {
  db = createDatabase(":memory:");
  let time = Date.parse("2026-11-29T00:00:00Z");
  const source = {
    fetchBoard: vi.fn(async () => [{ id: work.id, title: work.title, year: 2026, posterUrl: null, rank: 1 }]),
    fetchWork: vi.fn(async () => structuredClone(work)),
  };
  const service = createTencentAnimeService({ database: db.db, source, now: () => time });
  return {
    service,
    source,
    advance: (minutes: number) => {
      time += minutes * 60_000;
    },
  };
}
function inventory(title = work.title, episodes = [1, 2], season = 1) {
  const ts = "2026-11-29T00:00:00Z";
  let root = db.db.select().from(mediaRoots).get();
  root ??= db.db
    .insert(mediaRoots)
    .values({
      name: "动漫",
      containerPath: "emby://anime",
      mediaType: "tv",
      lastScanStatus: "completed",
      lastScannedAt: ts,
      createdAt: ts,
      updatedAt: ts,
    })
    .returning()
    .get();
  const item = db.db
    .insert(libraryItems)
    .values({
      mediaRootId: root.id,
      relativePath: `emby-${Math.random()}`,
      embyItemId: `emby-${Math.random()}`,
      embySeriesId: `series-${Math.random()}`,
      sourceTitle: title,
      sourceYear: 2026,
      createdAt: ts,
      updatedAt: ts,
    })
    .returning()
    .get();
  for (const number of episodes)
    db.db
      .insert(libraryEpisodes)
      .values({
        libraryItemId: item.id,
        parsedSeason: season,
        physicalSeason: season,
        episodeNumber: number,
        numberingMode: "seasonal",
        createdAt: ts,
      })
      .run();
  return item;
}

describe("Tencent anime catalog", () => {
  it("deduplicates four charts, includes paid episodes and waits before reporting gaps", async () => {
    const { service, advance } = setup();
    inventory();
    await service.sync();
    expect(service.catalog().items).toHaveLength(1);
    let item = service.catalog().items[0];
    expect(item.ranks).toHaveLength(4);
    expect(item.availability.status).toBe("waiting");
    expect(item.availability.waitingEpisodes.map((e) => e.number)).toEqual([3]);
    advance(31);
    item = service.catalog().items[0];
    expect(item.availability.status).toBe("missing_episodes");
    expect(item.availability.missingEpisodes[0].access).toBe("paid");
    expect(item.availability.missingEpisodes.map((e) => e.number)).toEqual([3]);
  });
  it("uses episode set difference and current inventory without a second sync", async () => {
    const { service, advance } = setup();
    const item = inventory(work.title, [1, 3]);
    await service.sync();
    advance(31);
    expect(service.catalog().items[0].availability.missingEpisodes.map((e) => e.number)).toEqual([2]);
    db.db
      .insert(libraryEpisodes)
      .values({ libraryItemId: item.id, parsedSeason: 1, episodeNumber: 2, createdAt: "2026-11-29" })
      .run();
    expect(service.catalog().items[0].availability.status).toBe("available");
  });
  it("does not report missing titles with empty or unsuccessful inventory", async () => {
    const { service, advance } = setup();
    await service.sync();
    advance(31);
    expect(service.catalog().items[0].availability.status).toBe("unknown");
    inventory("另一动画");
    expect(service.catalog().items[0].availability.status).toBe("missing_title");
    db.db.update(mediaRoots).set({ lastScanStatus: "failed" }).run();
    expect(service.catalog().items[0].availability.status).toBe("unknown");
  });
  it("preserves successful charts on failed or empty source responses", async () => {
    const { service, source, advance } = setup();
    await service.sync();
    source.fetchBoard.mockRejectedValue(new Error("source unavailable"));
    advance(31);
    await service.sync();
    expect(service.catalog().items).toHaveLength(1);
    expect(service.catalog().boards.every((b) => b.error)).toBe(true);
    source.fetchBoard.mockResolvedValue([]);
    advance(31);
    await service.sync();
    expect(service.catalog().items[0].ranks.every((r) => r.current)).toBe(true);
  });
  it("keeps dropped works and refreshes their details", async () => {
    const { service, source, advance } = setup();
    await service.sync();
    source.fetchBoard.mockResolvedValue([{ id: "anime002", title: "新作品", rank: 1, year: 2026, posterUrl: null }]);
    source.fetchWork.mockImplementation(async (id?: unknown) => ({ ...structuredClone(work), id: String(id) }));
    advance(31);
    await service.sync();
    expect(service.catalog().total).toBe(1);
    expect(service.catalog({ scope: "all" }).total).toBe(2);
    expect(source.fetchWork.mock.calls.length).toBe(3);
  });
  it("does not combine separate seasons and requires explicit selection", async () => {
    const { service, advance } = setup();
    const item = inventory(work.title, [1], 1);
    db.db
      .insert(libraryEpisodes)
      .values({ libraryItemId: item.id, parsedSeason: 2, episodeNumber: 2, createdAt: "2026-11-29" })
      .run();
    await service.sync();
    advance(31);
    expect(service.catalog().items[0].availability.status).toBe("needs_review");
    service.setMatch(work.id, { mode: "manual", libraryItemId: item.id, season: 1, episodeOffset: 0 });
    expect(service.catalog().items[0].availability.missingEpisodes.map((e) => e.number)).toEqual([2, 3]);
  });
  it("retains manual bindings by Emby identity when local row IDs change", async () => {
    const { service } = setup();
    const old = inventory();
    await service.sync();
    service.setMatch(work.id, { mode: "manual", libraryItemId: old.id, season: 1, episodeOffset: 0 });
    db.db.delete(libraryEpisodes).where(eq(libraryEpisodes.libraryItemId, old.id)).run();
    db.db.delete(libraryItems).where(eq(libraryItems.id, old.id)).run();
    const fresh = inventory();
    db.db
      .update(libraryItems)
      .set({ embyItemId: old.embyItemId, embySeriesId: old.embySeriesId })
      .where(eq(libraryItems.id, fresh.id))
      .run();
    expect(service.catalog().items[0].match.libraryItemId).toBe(fresh.id);
    expect(service.catalog().items[0].match.mode).toBe("manual");
  });
  it("excludes episodes before the selected season when applying a negative offset", async () => {
    const { service, advance } = setup();
    const item = inventory(work.title, [1], 2);
    await service.sync();
    service.setMatch(work.id, { mode: "manual", libraryItemId: item.id, season: 2, episodeOffset: -1 });
    advance(31);
    const result = service.catalog().items[0];
    expect(result.availability.localEpisodeNumbers).toEqual([2]);
    expect(result.availability.missingEpisodes.map((entry) => entry.number)).toEqual([3]);
  });
  it("keeps previous details on fetch failure and never calls a stale catalog complete", async () => {
    const { service, source, advance } = setup();
    inventory(work.title, [1, 2, 3]);
    await service.sync();
    source.fetchWork.mockRejectedValue(new Error("detail failed"));
    advance(16);
    await service.sync();
    expect(service.catalog().items[0].episodes).toHaveLength(3);
    expect(service.catalog().items[0].availability.status).toBe("unknown");
  });
  it("excludes upcoming works from missing statistics", async () => {
    const { service, source } = setup();
    source.fetchWork.mockResolvedValue({ ...work, releaseState: "upcoming", episodes: [] });
    await service.sync();
    expect(service.catalog().items[0].availability.status).toBe("upcoming");
  });
  it("coalesces sync and prevents publication after disabled during fetch", async () => {
    const { service, source } = setup();
    let resolve!: (value: Awaited<ReturnType<typeof source.fetchBoard>>) => void;
    source.fetchBoard.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const pending = service.sync();
    expect(service.sync()).toBe(pending);
    service.updateSettings({ enabled: false, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 30 });
    resolve([{ id: work.id, title: work.title, rank: 1, year: 2026, posterUrl: null }]);
    await pending;
    expect(service.catalog().total).toBe(0);
    expect(source.fetchBoard).toHaveBeenCalledTimes(1);
    await service.close();
  });
  it("does not overwrite a binding changed while details are fetching", async () => {
    const { service, source } = setup();
    inventory();
    await service.sync();
    source.fetchWork.mockImplementation(async () => {
      service.setMatch(work.id, { mode: "ignored", episodeOffset: 0 });
      return work;
    });
    await service.sync({ force: true });
    expect(createTencentStore(db.db).works()[0].binding.mode).toBe("ignored");
  });
});
