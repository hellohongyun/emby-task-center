import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryEpisodes, libraryItems, mediaItems, mediaRoots } from "@emby-task-center/database/schema";
import type { TencentCategory, TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { createTencentAnimeService } from "./service";

let handle: DatabaseHandle;
afterEach(() => handle?.close());
const at = "2026-11-30T00:00:00.000Z";
const title = "明确电影作品";

function setup(category: TencentCategory = "movie") {
  handle = createDatabase(":memory:");
  const database = handle.db;
  let sequence = 0;
  const mediaByTmdb = new Map<number, number>();
  const details: TencentWorkDetails = {
    id: "movieversion001",
    category,
    title,
    year: 2026,
    posterUrl: null,
    overview: "",
    tmdbId: null,
    releaseState: "released",
    episodesComplete: true,
    totalEpisodes: null,
    updateText: null,
    episodes: [],
    feature: { id: "movievideo001", title: "唯一有效正片", access: "vip", availableAt: null },
  };
  const source = {
    supportedCategories: [category],
    fetchBoard: async () => [{ id: details.id, category, title, year: 2026, posterUrl: null, rank: 1 }],
    fetchWork: async () => structuredClone(details),
  };
  const service = createTencentAnimeService({
    database,
    source,
    now: () => Date.parse(at),
    inventoryPolicy: () => ({ enabled: true, maxAgeMs: 60 * 60_000 }),
  });
  const movie = (
    options: { tmdbId?: number; valid?: boolean; stale?: boolean; year?: number | null; mixed?: boolean } = {},
  ) => {
    const suffix = ++sequence;
    const root = database
      .insert(mediaRoots)
      .values({
        name: `电影库${suffix}`,
        containerPath: `emby://movie-${suffix}`,
        mediaType: options.mixed ? "mixed" : "movie",
        lastScanStatus: options.valid === false ? "failed" : "completed",
        lastScannedAt: options.stale ? "2026-11-29T00:00:00.000Z" : at,
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    let mediaItemId: number | undefined;
    if (options.tmdbId) {
      mediaItemId = mediaByTmdb.get(options.tmdbId);
      if (!mediaItemId) {
        mediaItemId = database
          .insert(mediaItems)
          .values({
            title,
            tmdbId: options.tmdbId,
            mediaType: "movie",
            releaseYear: 2026,
            createdAt: at,
            updatedAt: at,
          })
          .returning()
          .get().id;
        mediaByTmdb.set(options.tmdbId, mediaItemId);
      }
    }
    return database
      .insert(libraryItems)
      .values({
        mediaRootId: root.id,
        mediaItemId,
        embyItemId: `movie-${suffix}`,
        relativePath: `movie-${suffix}`,
        sourceTitle: title,
        sourceYear: options.year === undefined ? 2026 : options.year,
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
  };
  const series = () => {
    const root = database
      .insert(mediaRoots)
      .values({
        name: "电视剧",
        containerPath: "emby://series",
        mediaType: "tv",
        lastScanStatus: "completed",
        lastScannedAt: at,
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    const item = database
      .insert(libraryItems)
      .values({
        mediaRootId: root.id,
        embyItemId: "ep001",
        embySeriesId: "series001",
        relativePath: "ep001",
        sourceTitle: title,
        sourceYear: 2026,
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    database
      .insert(libraryEpisodes)
      .values({ libraryItemId: item.id, parsedSeason: 1, episodeNumber: 1, createdAt: at })
      .run();
  };
  return { service, details, movie, series, result: () => service.catalog({ category }).items[0] };
}

describe("reliable automatic Movie copies and category boundaries", () => {
  it("automatically recognizes multiple exact-title same-year copies sharing one reliable TMDB identity", async () => {
    const { service, movie, result } = setup();
    movie({ tmdbId: 101 });
    movie({ tmdbId: 101 });
    await service.sync();
    expect(result()).toMatchObject({
      match: { mode: "auto", targetType: "movie", state: "matched", method: "movie_same_identity" },
      availability: { status: "available" },
    });
  });

  it.each([{ valid: false }, { stale: true }])(
    "skips an earlier invalid or stale copy when a fresh equivalent exists: %j",
    async (invalid) => {
      const { service, movie, result } = setup();
      movie({ tmdbId: 101, ...invalid });
      const fresh = movie({ tmdbId: 101 });
      await service.sync();
      expect(result()).toMatchObject({
        match: { libraryItemId: fresh.id, embyItemId: fresh.embyItemId },
        availability: { status: "available" },
      });
    },
  );

  it.each([202, undefined])("does not equate copies with conflicting or unknown TMDB identity: %s", async (tmdbId) => {
    const { service, movie, result } = setup();
    movie({ tmdbId: 101 });
    movie({ tmdbId });
    await service.sync();
    expect(result()).toMatchObject({
      match: { targetType: "movie", state: "ambiguous" },
      availability: { status: "needs_review" },
    });
  });

  it("does not replace a source TMDB identity even when all duplicate copies agree with each other", async () => {
    const { service, movie, details, result } = setup();
    details.tmdbId = 202;
    movie({ tmdbId: 101 });
    movie({ tmdbId: 101 });
    await service.sync();
    expect(result().match.reason).toContain("身份冲突");
    expect(result().availability.status).toBe("needs_review");
  });

  it("keeps unknown inventory type and year from being silently merged as duplicate copies", async () => {
    const { service, movie, result } = setup();
    movie({ tmdbId: 101 });
    movie({ mixed: true, year: null });
    await service.sync();
    expect(result().availability.status).toBe("needs_review");
    expect(result().match.state).toBe("ambiguous");
  });

  it("does not declare unavailable equivalent copies present or turn them into a missing-title claim", async () => {
    const { service, movie, result } = setup();
    movie({ tmdbId: 101, valid: false });
    movie({ tmdbId: 101, stale: true });
    await service.sync();
    expect(result().availability.status).toBe("unknown");
  });

  it("keeps a declared Movie without validated feature from auto-binding a same-name Series", async () => {
    const { service, details, series, result } = setup();
    delete details.feature;
    details.episodes = [{ id: "ep001", title: "第1集", number: 1, access: "vip", availableAt: null }];
    details.totalEpisodes = 1;
    series();
    await service.sync();
    expect(result().match).toMatchObject({ targetType: "movie", state: "ambiguous", libraryItemId: null });
    expect(result().availability.status).not.toBe("available");
  });

  it.each(["tv", "variety"] as const)(
    "does not infer Movie from an accidental single-video feature for %s",
    async (category) => {
      const { service, movie, result } = setup(category);
      movie();
      await service.sync();
      expect(result().match.targetType).not.toBe("movie");
      expect(result().availability.status).not.toBe("available");
    },
  );

  it.each(["anime", "documentary"] as const)(
    "retains strict explicit-feature Movie recognition for %s",
    async (category) => {
      const { service, movie, result } = setup(category);
      movie();
      await service.sync();
      expect(result()).toMatchObject({
        match: { targetType: "movie", state: "matched" },
        availability: { status: "available" },
      });
    },
  );
});
