import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryItems, mediaItems, mediaRoots } from "@emby-task-center/database/schema";
import { tencentAnimeMatchSchema, type TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import type { EmbyClient } from "../integrations/emby-client";
import { createEmbyScan } from "../library/emby-scanner";
import { createLibraryService } from "../library/service";
import { createTencentAnimeService } from "./service";
import { readTencentMovies } from "./movie-inventory";

let folder: string;
const handles: DatabaseHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
  if (folder) {
    if (dirname(folder) !== tmpdir()) throw new Error("unsafe_test_cleanup");
    rmSync(folder, { recursive: true, force: true });
  }
});
async function fixture() {
  folder = mkdtempSync(join(tmpdir(), "tencent-movie-"));
  const path = join(folder, "catalog.sqlite");
  const open = () => {
    const db = createDatabase(path);
    handles.push(db);
    return db;
  };
  const db = open();
  const emby = {
    configured: true,
    listLibraryItems: async () => [
      { id: "movie001", name: "动画剧场版", type: "movie", year: 2026, hasPrimaryImage: false },
    ],
    listItemEpisodes: async () => [],
  } as unknown as EmbyClient;
  const library = createLibraryService(
    [{ id: "movie", name: "电影库", mediaType: "movie", path: "emby:movie" }],
    createEmbyScan(emby),
    db.db,
  );
  await library.scanEnabledRoots();
  let details: TencentWorkDetails = {
    id: "cover1",
    title: "动画剧场版",
    year: 2026,
    posterUrl: null,
    overview: "",
    tmdbId: null,
    releaseState: "released",
    episodes: [],
    episodesComplete: true,
    totalEpisodes: 1,
    updateText: null,
    feature: { id: "video1", title: "电影正片", access: "paid", availableAt: null },
  };
  const source = {
    fetchBoard: async () => [{ id: details.id, title: details.title, year: 2026, posterUrl: null, rank: 1 }],
    fetchWork: async () => structuredClone(details),
  };
  let enabled = true;
  const service = createTencentAnimeService({
    database: db.db,
    source,
    inventoryPolicy: () => ({ enabled, maxAgeMs: 60 * 60_000 }),
  });
  await service.sync();
  const movie = service.candidates("", "movie")[0];
  const bind = () =>
    service.setMatch("cover1", {
      mode: "manual",
      targetType: "movie",
      libraryItemId: movie.libraryItemId,
      episodeOffset: 0,
    });
  return {
    db,
    service,
    source,
    movie,
    bind,
    library,
    open,
    change: (value: Partial<TencentWorkDetails>) => {
      details = { ...details, ...value };
    },
    enabled: (value: boolean) => {
      enabled = value;
    },
  };
}

describe("Tencent explicit movie mapping", () => {
  it("loads saved movie identities by their stable scope and bounds empty target queries", async () => {
    const { db, movie } = await fixture();
    const root = db.db.select().from(mediaRoots).get()!;
    db.db
      .insert(libraryItems)
      .values({
        mediaRootId: root.id,
        relativePath: "other-movie",
        embyItemId: "other-movie",
        sourceTitle: "另一部电影",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .run();
    expect(readTencentMovies(db.db)).toHaveLength(2);
    const targeted = readTencentMovies(db.db, undefined, {
      targets: [{ rootId: root.id, embyItemId: movie.embyItemId! }],
    });
    expect(targeted.map((item) => item.libraryItemId)).toEqual([movie.libraryItemId]);
    expect(readTencentMovies(db.db, undefined, { targets: [] })).toEqual([]);
    expect(
      readTencentMovies(db.db, undefined, { targets: [{ rootId: root.id + 1, embyItemId: movie.embyItemId! }] }),
    ).toEqual([]);
  });
  it("rejects future feature availability and does not promote an unknown release state", async () => {
    const { service, bind, change } = await fixture();
    bind();
    change({ feature: { id: "video1", title: "正片", access: "paid", availableAt: "2099-01-01T00:00:00Z" } });
    await service.sync({ force: true });
    expect(service.catalog().items[0].availability.status).toBe("unknown");
    change({ releaseState: "unknown" });
    await service.sync({ force: true });
    expect(service.catalog().items[0].availability.status).toBe("unknown");
  });
  it("does not switch a saved Movie binding to another root with the same Item ID", async () => {
    const { db, service, bind } = await fixture();
    bind();
    const original = db.db.select().from(mediaRoots).get()!;
    const at = new Date().toISOString();
    const root = db.db
      .insert(mediaRoots)
      .values({
        name: "另一电影库",
        containerPath: "emby:movie2",
        mediaType: "movie",
        lastScanStatus: "completed",
        lastScannedAt: at,
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    db.db
      .insert(libraryItems)
      .values({
        mediaRootId: root.id,
        embyItemId: "movie001",
        relativePath: "other-movie",
        sourceTitle: "另一部",
        createdAt: at,
        updatedAt: at,
      })
      .run();
    db.db.update(mediaRoots).set({ enabled: false }).where(eq(mediaRoots.id, original.id)).run();
    expect(service.catalog().items[0].match.state).toBe("unavailable");
    expect(service.catalog().items[0].match.title).toBe("动画剧场版");
  });
  it("only exposes movies through the explicit movie candidate type and never guesses from a one-part work", async () => {
    const { service, bind, change } = await fixture();
    expect(service.candidates()).toEqual([]);
    expect(service.candidates("", "movie")[0]).toMatchObject({
      mediaType: "movie",
      seasons: [],
      embyItemId: "movie001",
    });
    expect(service.catalog().items[0].match.targetType).toBe("movie");
    change({
      feature: undefined,
      episodes: [{ id: "single1", number: 1, title: "第1集", access: "vip", availableAt: null }],
    });
    await service.sync({ force: true });
    expect(service.catalog().items[0].match.targetType).not.toBe("movie");
    bind();
    expect(service.catalog().items[0].availability.status).toBe("available");
  });
  it("persists stable root and Movie IDs across reopening the file database and rescanning", async () => {
    const { db, service, bind, library, open, source, movie } = await fixture();
    bind();
    const before = service.catalog().items[0];
    expect(before.match).toMatchObject({ targetType: "movie", season: null, state: "matched", embyItemId: "movie001" });
    db.db.delete(libraryItems).run();
    await library.scanEnabledRoots();
    const reopened = createTencentAnimeService({ database: open().db, source });
    const after = reopened.catalog().items[0];
    expect(after.match.libraryItemId).not.toBe(movie.libraryItemId);
    expect(after.match.embyItemId).toBe("movie001");
    expect(after.availability.status).toBe("available");
    expect(after.firstSeenAt).toBe(before.firstSeenAt);
  });
  it("keeps binding but reports unavailable after its root is disabled", async () => {
    const { db, service, bind, movie } = await fixture();
    bind();
    db.db.update(mediaRoots).set({ enabled: false }).run();
    expect(service.candidates("", "movie")).toEqual([]);
    expect(service.catalog().items[0]).toMatchObject({
      match: { targetType: "movie", libraryItemId: movie.libraryItemId },
      availability: { status: "needs_review" },
    });
  });
  it("does not trust stale or disabled Emby movie inventory", async () => {
    const { db, service, bind, enabled } = await fixture();
    bind();
    enabled(false);
    expect(service.catalog().items[0].availability.status).toBe("unknown");
    enabled(true);
    db.db.update(mediaRoots).set({ lastScannedAt: "2020-01-01T00:00:00Z" }).run();
    expect(service.catalog().items[0].availability.status).toBe("unknown");
  });
  it("requires a confirmed single full feature, and retains unknown after incomplete source data", async () => {
    const { service, bind, change } = await fixture();
    bind();
    expect(service.catalog().items[0].availability.status).toBe("available");
    change({ feature: undefined, episodesComplete: false });
    await service.sync({ force: true });
    expect(service.catalog().items[0].availability.status).toBe("unknown");
    change({
      episodesComplete: true,
      totalEpisodes: 2,
      episodes: [1, 2].map((number) => ({
        id: `vid${number}`,
        number,
        title: String(number),
        access: "vip",
        availableAt: null,
      })),
    });
    await service.sync({ force: true });
    expect(service.catalog().items[0].availability.status).toBe("unknown");
  });
  it("does not treat an unrecognized mixed-root empty Series as a Movie", async () => {
    const { db } = await fixture();
    const at = new Date().toISOString();
    const root = db.db
      .insert(mediaRoots)
      .values({
        name: "混合",
        containerPath: "emby:mixed",
        mediaType: "mixed",
        lastScanStatus: "completed",
        lastScannedAt: at,
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    const ambiguous = db.db
      .insert(libraryItems)
      .values({
        mediaRootId: root.id,
        embyItemId: "unknown",
        sourceTitle: "同名",
        relativePath: "unknown",
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    expect(readTencentMovies(db.db).some((item) => item.libraryItemId === ambiguous.id)).toBe(false);
    const movieMeta = db.db
      .insert(mediaItems)
      .values({ title: "已确认电影", mediaType: "movie", createdAt: at, updatedAt: at })
      .returning()
      .get();
    db.db.update(libraryItems).set({ mediaItemId: movieMeta.id }).where(eq(libraryItems.id, ambiguous.id)).run();
    expect(readTencentMovies(db.db).some((item) => item.libraryItemId === ambiguous.id)).toBe(true);
    db.db.update(libraryItems).set({ embySeriesId: "real-series" }).where(eq(libraryItems.id, ambiguous.id)).run();
    expect(readTencentMovies(db.db).some((item) => item.libraryItemId === ambiguous.id)).toBe(false);
  });
  it("rejects mixing movie targets with seasons, segments, offsets or automatic matching", () => {
    const valid = { mode: "manual", targetType: "movie", libraryItemId: 1 };
    expect(tencentAnimeMatchSchema.safeParse(valid).success).toBe(true);
    for (const invalid of [
      { season: 1 },
      { episodeOffset: 1 },
      { mode: "auto" },
      { mode: "ignored" },
      { segments: [{ libraryItemId: 1, season: 1, sourceStart: 1, sourceEnd: null }] },
    ])
      expect(tencentAnimeMatchSchema.safeParse({ ...valid, ...invalid }).success).toBe(false);
  });
});
