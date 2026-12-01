import { afterEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryEpisodes, libraryItems, mediaItems, mediaRoots } from "@emby-task-center/database/schema";
import { hydrateTencentEpisodes, readTencentInventory } from "./inventory-read";

let db: DatabaseHandle;
afterEach(() => {
  vi.restoreAllMocks();
  db?.close();
});
const at = "2026-11-29T00:00:00.000Z";
function setup() {
  db = createDatabase(":memory:");
  const root = db.db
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
  const media = db.db
    .insert(mediaItems)
    .values({ mediaType: "tv", title: "动画0", aliases: ["旧别名"], createdAt: at, updatedAt: at })
    .returning()
    .get();
  return { root, media };
}

it("aggregates episode rows before returning candidates and loads only the selected series directories", () => {
  const { root, media } = setup();
  db.db.transaction(() => {
    for (let series = 0; series < 60; series++)
      for (let number = 1; number <= 60; number++) {
        const row = db.db
          .insert(libraryItems)
          .values({
            mediaRootId: root.id,
            mediaItemId: series === 0 ? media.id : null,
            relativePath: `${series}/${number}`,
            embyItemId: `ep-${series}-${number}`,
            embySeriesId: `series-${series}`,
            sourceTitle: `动画${series}`,
            createdAt: at,
            updatedAt: at,
          })
          .returning()
          .get();
        db.db
          .insert(libraryEpisodes)
          .values({
            libraryItemId: row.id,
            parsedSeason: number <= 30 ? 1 : 2,
            episodeNumber: ((number - 1) % 30) + 1,
            numberingMode: "seasonal",
            createdAt: at,
          })
          .run();
      }
  });
  const reads = vi.spyOn(db.db, "all");
  const inventory = readTencentInventory(db.db, undefined, { episodes: false });
  expect(inventory.items).toHaveLength(60);
  expect(inventory.items.every((item) => !item.episodes.length)).toBe(true);
  expect(inventory.items[0].seasons).toEqual([1, 2]);
  const selected = inventory.items.slice(0, 2);
  hydrateTencentEpisodes(
    db.db,
    inventory.items,
    selected.map((item) => item.libraryItemId),
  );
  expect(selected.map((item) => item.episodes.length)).toEqual([60, 60]);
  expect(inventory.items.slice(2).every((item) => !item.episodes.length)).toBe(true);
  const materialized = reads.mock.results
    .filter((result) => result.type === "return" && Array.isArray(result.value))
    .map((result) => (result.value as unknown[]).length);
  expect(Math.max(...materialized)).toBeLessThanOrEqual(120);
});

it("invalidates cached candidates immediately after root scan changes, and bounds metadata-only cache time", () => {
  const { root, media } = setup();
  db.db
    .insert(libraryItems)
    .values({
      mediaRootId: root.id,
      mediaItemId: media.id,
      relativePath: "series",
      embyItemId: "series-0",
      embySeriesId: "series-0",
      sourceTitle: "动画0",
      createdAt: at,
      updatedAt: at,
    })
    .run();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(at));
  const read = () => readTencentInventory(db.db, undefined, { episodes: false, cache: true });
  expect(read().items[0].aliases).toContain("旧别名");
  db.db
    .update(mediaItems)
    .set({ aliases: ["新别名"] })
    .where(eq(mediaItems.id, media.id))
    .run();
  expect(read().items[0].aliases).toContain("旧别名");
  clock.mockReturnValue(Date.parse(at) + 30_001);
  expect(read().items[0].aliases).toContain("新别名");
  db.db
    .update(mediaRoots)
    .set({ lastScannedAt: "2026-11-29T00:00:31.000Z", enabled: false })
    .where(eq(mediaRoots.id, root.id))
    .run();
  expect(read().items).toHaveLength(0);
  db.db.update(mediaRoots).set({ enabled: true }).where(eq(mediaRoots.id, root.id)).run();
  expect(read().items).toHaveLength(1);
  const disabled = readTencentInventory(
    db.db,
    { enabled: false, now: Date.parse(at) + 31_000, maxAgeMs: 3600_000 },
    { episodes: false, cache: true },
  );
  expect(disabled.items[0].valid).toBe(false);
  expect(disabled.state.enabled).toBe(false);
});

it("loads legacy poster identities with either null or empty series IDs without merging explicit identities", () => {
  const { root, media } = setup();
  for (const [index, seriesId] of [null, "", "other-series"].entries()) {
    const row = db.db
      .insert(libraryItems)
      .values({
        mediaRootId: root.id,
        mediaItemId: media.id,
        relativePath: `legacy/${index}`,
        embySeriesId: seriesId,
        posterPath: "emby:legacy-series",
        sourceTitle: "动画0",
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    db.db
      .insert(libraryEpisodes)
      .values({
        libraryItemId: row.id,
        parsedSeason: 1,
        episodeNumber: index + 1,
        numberingMode: "seasonal",
        createdAt: at,
      })
      .run();
  }
  const inventory = readTencentInventory(db.db, undefined, { episodes: false });
  const legacy = inventory.items.find((item) => item.embyItemId === "legacy-series")!;
  hydrateTencentEpisodes(db.db, inventory.items, [legacy.libraryItemId]);
  expect(legacy.episodes.map((episode) => episode.number)).toEqual([1, 2]);
  expect(inventory.items.find((item) => item.embyItemId === "other-series")!.episodes).toEqual([]);
});
