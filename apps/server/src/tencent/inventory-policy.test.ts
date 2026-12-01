import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryItems, libraryEpisodes, mediaRoots } from "@emby-task-center/database/schema";
import { createTencentAnimeService } from "./service";
import { readTencentInventory } from "./match";

let db: DatabaseHandle;
afterEach(() => db?.close());
async function fixture(manual = false, multi = false) {
  db = createDatabase(":memory:");
  const now = Date.parse("2026-11-29T08:00:00Z");
  const at = new Date(now).toISOString();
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
  const candidate = db.db
    .insert(libraryItems)
    .values({
      mediaRootId: root.id,
      sourceTitle: "时效动画",
      sourceYear: 2026,
      embySeriesId: "series1",
      embyItemId: "episode1",
      relativePath: "episode1",
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
  db.db
    .insert(libraryEpisodes)
    .values({
      libraryItemId: candidate.id,
      parsedSeason: 1,
      episodeNumber: 1,
      numberingMode: "seasonal",
      createdAt: at,
    })
    .run();
  let enabled = true;
  const source = {
    fetchBoard: async () => [{ id: "cover1", title: "时效动画", rank: 1, year: 2026, posterUrl: null }],
    fetchWork: async () => ({
      id: "cover1",
      title: "时效动画",
      year: 2026,
      posterUrl: null,
      tmdbId: null,
      overview: "",
      releaseState: "released" as const,
      episodesComplete: true,
      totalEpisodes: 2,
      updateText: null,
      episodes: [1, 2].map((number) => ({
        id: `video${number}`,
        title: String(number),
        number,
        access: "vip" as const,
        availableAt: null,
      })),
    }),
  };
  const service = createTencentAnimeService({
    database: db.db,
    source,
    now: () => now,
    inventoryPolicy: () => ({ enabled, maxAgeMs: 60 * 60_000 }),
  });
  service.updateSettings({ enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 });
  await service.sync();
  if (manual)
    service.setMatch(
      "cover1",
      multi
        ? {
            mode: "manual",
            episodeOffset: 0,
            segments: [{ libraryItemId: candidate.id, season: 1, sourceStart: 1, sourceEnd: null, episodeOffset: 0 }],
          }
        : { mode: "manual", libraryItemId: candidate.id, season: 1, episodeOffset: 0 },
    );
  return {
    service,
    now,
    root,
    enabled: (value: boolean) => {
      enabled = value;
    },
  };
}

describe("Tencent inventory freshness", () => {
  it.each([false, true])("does not report missing when Emby is disabled, manual=%s", async (manual) => {
    const { service, enabled } = await fixture(manual);
    expect(service.catalog().items[0].availability.status).toBe("missing_episodes");
    enabled(false);
    expect(service.catalog().items[0].availability).toMatchObject({ status: "unknown", missingEpisodes: [] });
    expect(service.catalog().inventory).toMatchObject({ enabled: false, stale: true });
    enabled(true);
    expect(service.catalog().items[0].availability.status).toBe("missing_episodes");
  });
  it.each(["expired", "future", "invalid", "missing", "failed"])(
    "marks %s inventory unknown without demanding a new binding",
    async (kind) => {
      const { service, root, now } = await fixture(true, true);
      const timestamp =
        kind === "expired"
          ? new Date(now - 61 * 60_000).toISOString()
          : kind === "future"
            ? new Date(now + 1).toISOString()
            : kind === "invalid"
              ? "invalid-date"
              : kind === "missing"
                ? null
                : new Date(now).toISOString();
      db.db
        .update(mediaRoots)
        .set({ lastScannedAt: timestamp, lastScanStatus: kind === "failed" ? "failed" : "completed" })
        .where(eq(mediaRoots.id, root.id))
        .run();
      const item = service.catalog().items[0];
      expect(item.availability.status).toBe("unknown");
      expect(item.availability.reason).not.toContain("重新关联");
      expect(service.catalog().inventory?.stale).toBe(true);
      expect(readTencentInventory(db.db, { enabled: true, now, maxAgeMs: 60 * 60_000 }).items[0].valid).toBe(false);
      db.db
        .update(mediaRoots)
        .set({ lastScannedAt: new Date(now).toISOString(), lastScanStatus: "completed" })
        .where(eq(mediaRoots.id, root.id))
        .run();
      expect(service.catalog().items[0].availability.status).toBe("missing_episodes");
    },
  );
  it("uses the oldest relevant root time and allows fresh matches despite another root being stale", async () => {
    const { service, now } = await fixture();
    const old = new Date(now - 90 * 60_000).toISOString();
    db.db
      .insert(mediaRoots)
      .values({
        name: "旧动漫库",
        containerPath: "emby:other",
        mediaType: "tv",
        lastScannedAt: old,
        lastScanStatus: "completed",
        createdAt: old,
        updatedAt: old,
      })
      .run();
    expect(service.catalog().inventory).toMatchObject({ lastScannedAt: old, stale: true });
    expect(service.catalog().items[0].availability.status).toBe("missing_episodes");
    // A missing title requires a complete fresh inventory, even if another title can still be compared.
    db.db.update(libraryItems).set({ sourceTitle: "不同作品" }).run();
    expect(service.catalog().items[0].availability.status).toBe("unknown");
  });
});
