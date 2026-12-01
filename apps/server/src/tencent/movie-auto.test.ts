import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryItems, mediaItems, mediaRoots } from "@emby-task-center/database/schema";
import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import type { EmbyClient } from "../integrations/emby-client";
import { createEmbyScan } from "../library/emby-scanner";
import { createLibraryService } from "../library/service";
import { createTencentAnimeService } from "./service";
import { createTencentStore } from "./store";

let db: DatabaseHandle;
afterEach(() => db?.close());
async function setup(
  options: { movie?: boolean; empty?: boolean; sourceYear?: number | null; movieYear?: number | null } = {},
) {
  db = createDatabase(":memory:");
  let clock = Date.parse("2026-11-29T08:00:00Z");
  const sourceYear = options.sourceYear === undefined ? 2026 : options.sourceYear;
  const movieYear = options.movieYear === undefined ? 2026 : options.movieYear;
  const emby = {
    configured: true,
    listLibraryItems: async () =>
      options.empty
        ? []
        : options.movie === false
          ? [{ id: "othermovie", name: "其他电影", type: "movie", year: movieYear }]
          : [{ id: "movie1", name: "动画单一正片", type: "movie", year: movieYear }],
    listItemEpisodes: async () => [],
  } as unknown as EmbyClient;
  const library = createLibraryService(
    [{ id: "movie", name: "电影", mediaType: "movie", path: "emby:movie" }],
    createEmbyScan(emby),
    db.db,
  );
  await library.scanEnabledRoots();
  db.db
    .update(mediaRoots)
    .set({ lastScannedAt: new Date(clock).toISOString(), lastScanStatus: "completed" })
    .run();
  let details: TencentWorkDetails = {
    id: "cover1",
    title: "动画单一正片",
    year: sourceYear,
    posterUrl: null,
    overview: "",
    tmdbId: null,
    releaseState: "released",
    totalEpisodes: 1,
    episodes: [],
    episodesComplete: true,
    updateText: null,
    feature: { id: "feature1", title: "唯一完整正片", access: "paid", availableAt: null },
  };
  const source = {
    fetchBoard: async () => [{ id: details.id, title: details.title, year: sourceYear, posterUrl: null, rank: 1 }],
    fetchWork: async () => structuredClone(details),
  };
  const service = createTencentAnimeService({
    database: db.db,
    source,
    now: () => clock,
    inventoryPolicy: () => ({ enabled: true, maxAgeMs: 60 * 60_000 }),
  });
  service.updateSettings({ enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 30 });
  await service.sync();
  return {
    service,
    advance: (minutes: number) => {
      clock += minutes * 60_000;
    },
    change: (value: Partial<TencentWorkDetails>) => {
      details = { ...details, ...value };
    },
  };
}
async function addSeries(year: number | null = 2026) {
  const emby = {
    configured: true,
    listLibraryItems: async () => [{ id: "series1", name: "动画单一正片", type: "tv", year }],
    listItemEpisodes: async () => [{ id: "seriesep1", seasonNumber: 1, episodeNumber: 1 }],
  } as unknown as EmbyClient;
  const library = createLibraryService(
    [{ id: "tv", name: "剧集", mediaType: "tv", path: "emby:tv" }],
    createEmbyScan(emby),
    db.db,
  );
  await library.scanEnabledRoots();
  db.db.update(mediaRoots).set({ lastScannedAt: "2026-11-29T08:00:00Z", lastScanStatus: "completed" }).run();
}

describe("Tencent strictly identified automatic movie matching", () => {
  it("keeps a completely empty snapshot unknown even after the feature grace period", async () => {
    const { service, advance } = await setup({ empty: true });
    advance(31);
    expect(service.catalog().items[0].availability.status).toBe("unknown");
  });
  it("does not replace a confirmed TMDB identity with another same-name same-year Movie", async () => {
    const { service, change } = await setup();
    const at = "2026-11-29T08:00:00Z";
    const media = db.db
      .insert(mediaItems)
      .values({ title: "动画单一正片", mediaType: "movie", tmdbId: 333, createdAt: at, updatedAt: at })
      .returning()
      .get();
    db.db.update(libraryItems).set({ mediaItemId: media.id }).run();
    change({ tmdbId: 222 });
    await service.sync({ force: true });
    expect(service.catalog().items[0].availability.status).toBe("needs_review");
    expect(service.catalog().items[0].match.reason).toContain("身份冲突");
  });
  it("automatically links a unique reliable exact-title same-year Movie with an explicit source feature", async () => {
    const { service } = await setup();
    expect(service.catalog().items[0]).toMatchObject({
      match: { mode: "auto", targetType: "movie", state: "matched", embyItemId: "movie1" },
      availability: { status: "available" },
    });
  });
  it.each([2026, null])("requires review when a compatible same-title Series exists, year=%s", async (year) => {
    const { service } = await setup();
    await addSeries(year);
    const item = service.catalog().items[0];
    expect(item.availability.status).toBe("needs_review");
    expect(item.match.reason).toContain("同名剧集");
  });
  it.each([{ sourceYear: null }, { movieYear: null }])(
    "requires confirmed source and inventory years %j",
    async (options) => {
      const { service } = await setup(options);
      expect(service.catalog().items[0].availability.status).toBe("needs_review");
    },
  );
  it("does not pick among duplicate same-title movie versions", async () => {
    const { service } = await setup();
    const movie = db.db.select().from(libraryItems).get()!;
    db.db
      .insert(libraryItems)
      .values({ ...movie, id: undefined, relativePath: "second-version", embyItemId: "movie2", posterPath: null })
      .run();
    expect(service.catalog().items[0].availability.status).toBe("needs_review");
  });
  it("keeps unknown mixed-library same-title items from being reported missing", async () => {
    const { service, advance } = await setup({ movie: false });
    const at = "2026-11-29T08:00:00Z";
    const root = db.db
      .insert(mediaRoots)
      .values({
        name: "未识别混合库",
        mediaType: "mixed",
        containerPath: "emby:mixed",
        lastScannedAt: at,
        lastScanStatus: "completed",
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    db.db
      .insert(libraryItems)
      .values({
        mediaRootId: root.id,
        embyItemId: "unknown",
        sourceTitle: "动画单一正片",
        sourceYear: 2026,
        relativePath: "unknown",
        createdAt: at,
        updatedAt: at,
      })
      .run();
    advance(31);
    expect(service.catalog().items[0].availability.status).toBe("needs_review");
  });
  it("starts grace from feature confirmation even if the work was discovered long before", async () => {
    const { service, advance } = await setup({ movie: false });
    const store = createTencentStore(db.db);
    const work = store.works()[0];
    work.firstSeenAt = "2020-01-01T00:00:00Z";
    store.write(work);
    expect(service.catalog().items[0].availability.status).toBe("waiting");
    advance(31);
    expect(service.catalog().items[0].availability.status).toBe("missing_title");
  });
  it("does not assert a missing feature if any enabled root is incomplete, and ignores disabled roots", async () => {
    const { service, advance } = await setup({ movie: false });
    advance(31);
    const at = "2026-11-29T08:00:00Z";
    const root = db.db
      .insert(mediaRoots)
      .values({
        name: "未扫描",
        mediaType: "tv",
        containerPath: "emby:incomplete",
        lastScanStatus: "failed",
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    expect(service.catalog().items[0].availability.status).toBe("unknown");
    db.db.update(mediaRoots).set({ enabled: false }).where(eq(mediaRoots.id, root.id)).run();
    expect(service.catalog().items[0].availability.status).toBe("missing_title");
  });
  it("honors explicit manual movie selection even when a Series with the same title exists", async () => {
    const { service } = await setup();
    const movie = service.candidates("", "movie")[0];
    await addSeries();
    service.setMatch("cover1", {
      mode: "manual",
      targetType: "movie",
      libraryItemId: movie.libraryItemId,
      episodeOffset: 0,
    });
    expect(service.catalog().items[0]).toMatchObject({
      match: { mode: "manual", targetType: "movie" },
      availability: { status: "available" },
    });
  });
  it("uses exact normalized aliases but does not expand fuzzy or title-keyword matching", async () => {
    const { service, change } = await setup();
    const at = "2026-11-29T08:00:00Z";
    const media = db.db
      .insert(mediaItems)
      .values({ title: "动画单一正片", mediaType: "movie", aliases: ["备用·片名"], createdAt: at, updatedAt: at })
      .returning()
      .get();
    db.db.update(libraryItems).set({ mediaItemId: media.id }).run();
    change({ title: "备用 片名" });
    await service.sync({ force: true });
    expect(service.catalog().items[0].availability.status).toBe("available");
    change({ title: "备用片名续篇剧场版" });
    await service.sync({ force: true });
    expect(service.catalog().items[0].match.state).toBe("unmatched");
  });
});
