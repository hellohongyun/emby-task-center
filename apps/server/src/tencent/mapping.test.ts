import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryItems, libraryEpisodes, mediaRoots } from "@emby-task-center/database/schema";
import { tencentAnimeMatchSchema, type TencentMappingSegmentInput } from "@emby-task-center/contracts/tencent-anime";
import type { EmbyClient } from "../integrations/emby-client";
import { createEmbyScan } from "../library/emby-scanner";
import { createLibraryService } from "../library/service";
import { createTencentAnimeService } from "./service";
import { createTencentStore } from "./store";

let db: DatabaseHandle;
afterEach(() => db?.close());
async function fixture() {
  db = createDatabase(":memory:");
  const emby = {
    configured: true,
    listLibraryItems: async () => [{ id: "series1", name: "跨季动画", type: "tv", year: 2026, hasPrimaryImage: false }],
    listItemEpisodes: async () => [
      { id: "s1e1", seasonNumber: 1, episodeNumber: 1, episodeNumberEnd: 2 },
      { id: "s2e1", seasonNumber: 2, episodeNumber: 1 },
      { id: "s2e2", seasonNumber: 2, episodeNumber: 2 },
    ],
  } as unknown as EmbyClient;
  const roots = [{ id: "root1", name: "动漫主库", mediaType: "tv" as const, path: "emby:root1" }];
  const library = createLibraryService(roots, createEmbyScan(emby), db.db);
  await library.scanEnabledRoots();
  const source = {
    fetchBoard: async () => [{ id: "cover1", title: "跨季动画", year: 2026, posterUrl: null, rank: 1 }],
    fetchWork: async () => ({
      id: "cover1",
      title: "跨季动画",
      year: 2026,
      posterUrl: null,
      overview: "",
      tmdbId: null,
      releaseState: "released" as const,
      episodesComplete: true,
      totalEpisodes: 5,
      updateText: null,
      episodes: [1, 2, 3, 4, 5].map((number) => ({
        id: `video${number}`,
        number,
        title: `第${number}集`,
        access: "paid" as const,
        availableAt: null,
      })),
    }),
  };
  const service = createTencentAnimeService({ database: db.db, source });
  service.updateSettings({ enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 });
  await service.sync();
  const candidate = service.candidates()[0];
  const segments: TencentMappingSegmentInput[] = [
    { libraryItemId: candidate.libraryItemId, season: 1, sourceStart: 1, sourceEnd: 2, episodeOffset: 0 },
    { libraryItemId: candidate.libraryItemId, season: 2, sourceStart: 3, sourceEnd: null, episodeOffset: -2 },
  ];
  return { service, library, emby, segments, candidate };
}

describe("Tencent multi-season source intervals", () => {
  it("rejects reusing the same local episodes for different source intervals", async () => {
    const { service, segments } = await fixture();
    segments[1].season = 1;
    expect(() => service.setMatch("cover1", { mode: "manual", segments, episodeOffset: 0 })).toThrow(
      "invalid_emby_binding",
    );
  });
  it("maps continuous Tencent episodes across seasons, including Emby combined episodes", async () => {
    const { service, segments } = await fixture();
    service.setMatch("cover1", { mode: "manual", segments, episodeOffset: 0 });
    const item = service.catalog().items[0];
    expect(item.match.segments?.map((segment) => segment.available)).toEqual([true, true]);
    expect(item.availability.localEpisodeNumbers).toEqual([1, 2, 3, 4]);
    expect(item.availability.missingEpisodes.map((episode) => episode.number)).toEqual([5]);
    expect(item.availability.status).toBe("missing_episodes");
    expect(item.availability.missingEpisodes[0].access).toBe("paid");
    expect(createTencentStore(db.db).works()[0].binding.segments?.[0].embyItemId).toBe("series1");
  });
  it("requires review for released episodes outside the configured intervals", async () => {
    const { service, segments } = await fixture();
    segments[1].sourceStart = 4;
    service.setMatch("cover1", { mode: "manual", segments, episodeOffset: 0 });
    const item = service.catalog().items[0];
    expect(item.availability.status).toBe("needs_review");
    expect(item.availability.reason).toContain("未覆盖");
    expect(item.availability.missingEpisodes).toEqual([]);
  });
  it("keeps stable series identity and selected root after rescan row replacement", async () => {
    const { service, library, segments, candidate } = await fixture();
    service.setMatch("cover1", { mode: "manual", segments, episodeOffset: 0 });
    db.db.delete(libraryEpisodes).run();
    db.db.delete(libraryItems).run();
    await library.scanEnabledRoots();
    const item = service.catalog().items[0];
    expect(item.match.state).toBe("matched");
    expect(item.match.segments?.[0].libraryItemId).not.toBe(candidate.libraryItemId);
    expect(item.match.segments?.[0].embyItemId).toBe("series1");
    expect(item.availability.missingEpisodes.map((episode) => episode.number)).toEqual([5]);
  });
  it("does not silently bind another library with the same upstream series ID", async () => {
    const { service, segments, emby } = await fixture();
    service.setMatch("cover1", { mode: "manual", segments, episodeOffset: 0 });
    const originalRoot = db.db.select().from(mediaRoots).get()!;
    const second = createLibraryService(
      [{ id: "root2", name: "另一库", mediaType: "tv", path: "emby:root2" }],
      createEmbyScan(emby),
      db.db,
    );
    await second.scanEnabledRoots();
    db.db.update(mediaRoots).set({ enabled: false }).where(eq(mediaRoots.id, originalRoot.id)).run();
    const item = service.catalog().items[0];
    expect(item.match.state).toBe("unavailable");
    expect(item.match.segments?.[0]).toMatchObject({ libraryItemId: segments[0].libraryItemId, available: false });
    expect(item.availability.status).toBe("needs_review");
  });
  it("retains old single-season bindings with a negative episode offset", async () => {
    const { service, candidate } = await fixture();
    service.setMatch("cover1", {
      mode: "manual",
      libraryItemId: candidate.libraryItemId,
      season: 2,
      episodeOffset: -2,
    });
    const item = service.catalog().items[0];
    expect(item.match.segments).toBeUndefined();
    expect(item.availability.localEpisodeNumbers).toEqual([3, 4]);
    expect(item.availability.missingEpisodes.map((episode) => episode.number)).toEqual([5]);
  });
  it("supports separate series for different source intervals", async () => {
    const { service, segments, emby } = await fixture();
    const otherEmby = {
      ...emby,
      listLibraryItems: async () => [
        { id: "series2", name: "动画后篇", type: "tv", year: 2026, hasPrimaryImage: false },
      ],
      listItemEpisodes: async () => [{ id: "other1", seasonNumber: 1, episodeNumber: 1, episodeNumberEnd: 3 }],
    } as unknown as EmbyClient;
    const second = createLibraryService(
      [{ id: "root2", name: "动漫后篇", mediaType: "tv", path: "emby:root2" }],
      createEmbyScan(otherEmby),
      db.db,
    );
    await second.scanEnabledRoots();
    const candidate = service.candidates("后篇")[0];
    segments[1] = {
      libraryItemId: candidate.libraryItemId,
      season: 1,
      sourceStart: 3,
      sourceEnd: null,
      episodeOffset: -2,
    };
    service.setMatch("cover1", { mode: "manual", segments, episodeOffset: 0 });
    expect(service.catalog().items[0].availability.status).toBe("available");
    expect(service.catalog().items[0].availability.localEpisodeNumbers).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("Tencent mapping validation", () => {
  const segment = { libraryItemId: 1, season: 1, sourceStart: 1, sourceEnd: 10, episodeOffset: 0 };
  it.each([
    [segment, { ...segment, sourceStart: 10, sourceEnd: 20 }],
    [
      { ...segment, sourceEnd: null },
      { ...segment, sourceStart: 11, sourceEnd: 20 },
    ],
    [{ ...segment, sourceStart: 20 }],
    [{ ...segment, episodeOffset: -1 }],
    [],
  ])("rejects overlapping, invalid or empty mapping %j", (...segments) => {
    const list = Array.isArray(segments[0]) ? segments[0] : segments;
    expect(tencentAnimeMatchSchema.safeParse({ mode: "manual", segments: list }).success).toBe(false);
  });
});
