import { afterEach, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryEpisodes, libraryItems, mediaRoots } from "@emby-task-center/database/schema";
import { createTencentAnimeService } from "./service";
import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { createTencentStore } from "./store";

let database: DatabaseHandle;
const at = "2026-11-29T00:00:00.000Z";
afterEach(() => database?.close());
function setup() {
  database = createDatabase(":memory:");
  const root = database.db
    .insert(mediaRoots)
    .values({
      name: "动漫",
      mediaType: "tv",
      containerPath: "emby:anime",
      lastScanStatus: "completed",
      lastScannedAt: at,
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
  for (let season = 1; season <= 5; season++)
    for (let number = 1; number <= 3; number++) {
      const item = database.db
        .insert(libraryItems)
        .values({
          mediaRootId: root.id,
          relativePath: `${season}/${number}`,
          sourceTitle: "星海",
          sourceYear: 2017,
          embyItemId: `ep${season}${number}`,
          embySeriesId: "series1",
          createdAt: at,
          updatedAt: at,
        })
        .returning()
        .get();
      database.db
        .insert(libraryEpisodes)
        .values({
          libraryItemId: item.id,
          parsedSeason: season,
          episodeNumber: number,
          numberingMode: "seasonal",
          createdAt: at,
        })
        .run();
    }
  const details: TencentWorkDetails = {
    id: "anime001",
    title: "星海年番",
    year: 2022,
    premiereDate: "2022-07-31",
    posterUrl: null,
    overview: "",
    tmdbId: null,
    releaseState: "released",
    episodesComplete: true,
    totalEpisodes: 100,
    updateText: null,
    episodes: [1, 2, 3, 4].map((number) => ({
      id: `video${number}`,
      number,
      title: `第${number}集`,
      access: number === 4 ? "paid" : "vip",
      availableAt: null,
    })),
  };
  let fetches = 0;
  const service = createTencentAnimeService({
    database: database.db,
    now: () => Date.parse(at),
    source: {
      fetchBoard: async () => [
        { id: details.id, title: details.title, year: details.year, rank: 1, posterUrl: null },
        { id: "anime002", title: "星海合集篇", year: 2022, rank: 2, posterUrl: null },
        { id: "anime003", title: "星海年番总集篇", year: 2022, rank: 3, posterUrl: null },
      ],
      fetchWork: async (id) => {
        fetches++;
        if (id !== details.id) throw Error("compilation fetched");
        return details;
      },
    },
    identityProvider: async () => ({
      seasons: [1, 2, 3, 4, 5].map((season) => ({
        season,
        premiereDate: season === 5 ? "2022-07-31" : `${2016 + season}-01-01`,
        premiereYear: 2016 + season,
        episodes: [],
      })),
    }),
  });
  service.updateSettings({ enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 });
  return { service, fetches: () => fetches };
}
it("learns the actual fifth season from metadata, excludes compilations without deleting historical records, and respects manual correction", async () => {
  const { service, fetches } = setup();
  await service.sync();
  const catalog = service.catalog();
  expect(fetches()).toBe(1);
  expect(catalog.items).toHaveLength(1);
  expect(catalog.boards.every((board) => board.count === 1)).toBe(true);
  const work = catalog.items[0];
  expect(work.match).toMatchObject({
    mode: "auto",
    state: "matched",
    embyItemId: "series1",
    season: 5,
    episodeOffset: 0,
    confidence: "high",
  });
  expect(work.availability).toMatchObject({
    status: "missing_episodes",
    missingEpisodes: [{ number: 4, access: "paid" }],
  });
  expect(createTencentStore(database.db).works()).toHaveLength(3);
  expect(() =>
    service.setMatch("anime002", {
      mode: "manual",
      libraryItemId: work.match.libraryItemId!,
      season: 1,
      episodeOffset: 0,
    }),
  ).toThrow("tencent_compilation_excluded");
  service.setMatch(work.id, { mode: "manual", libraryItemId: work.match.libraryItemId!, season: 4, episodeOffset: 0 });
  await service.sync({ force: true });
  expect(service.catalog().items[0].match).toMatchObject({ mode: "manual", season: 4 });
  await service.close();
});
it("keeps a related multi-season work in review when metadata cannot be verified", async () => {
  const { service } = setup();
  await service.sync();
  database.db.run((await import("drizzle-orm")).sql`DELETE FROM tencent_anime_identity_cache`);
  expect(service.catalog().items[0].availability.status).toBe("needs_review");
  expect(service.catalog().items[0].availability.missingEpisodes).toEqual([]);
  await service.close();
});
