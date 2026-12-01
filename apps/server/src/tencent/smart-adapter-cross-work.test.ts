import { describe, expect, it } from "vitest";
import { createTencentMatchIndex, type InventoryCandidate } from "./match";
import { matchTencentSeriesSmart } from "./smart-adapter";
import { inferTencentSmartMatch } from "./smart-match";
import { smartWorkOf } from "./identity-cache";
import { tencentAvailability } from "./availability";
import type { StoredWork } from "./store";
import { hasFreshTencentInventory } from "./live-inventory";
import { tencentLocalEpisodes } from "./live-inventory";
import { createDatabase } from "@emby-task-center/database/client";
import { applyTencentIdentityCache, refreshTencentIdentity, tencentIdentityDue } from "./identity-cache";

const now = Date.parse("2026-11-30T02:00:00Z");
const settings = { enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 };
function fixture() {
  const stories = Array.from({ length: 24 }, (_, index) => `独立正片故事${String.fromCharCode(0x4e00 + index)}篇章`);
  const at = new Date(now).toISOString();
  const work: StoredWork = {
    details: {
      id: "crosswork001",
      title: "星河英雄续篇",
      year: 2020,
      premiereDate: "2020-01-01",
      tmdbId: null,
      posterUrl: null,
      overview: "",
      releaseState: "released",
      episodesComplete: true,
      totalEpisodes: 24,
      updateText: "全24集",
      episodes: stories.map((subtitle, index) => ({
        id: `source${index + 1}`,
        number: index + 1,
        title: `第${index + 1}集`,
        subtitle,
        durationSeconds: 1200,
        access: "vip",
        availableAt: null,
      })),
    },
    ranks: [{ board: "search", rank: 1, previousRank: null, current: true, seenAt: at }],
    firstSeenAt: at,
    lastSeenAt: at,
    detailFetchedAt: at,
    detailAttemptAt: at,
    detailError: null,
    episodeFirstSeen: {},
    binding: { mode: "auto", episodeOffset: 0 },
  };
  const make = (
    id: number,
    title: string,
    sourceStart: number,
    numbers: number[],
    sizes: number[],
    year: number,
  ): InventoryCandidate => {
    let physical = 0;
    const seasons = sizes.map((size, index) => {
      const episodes = Array.from({ length: size }, (_, entry) => ({
        number: physical + entry + 1,
        title: stories[sourceStart + physical + entry],
        durationSeconds: 1210,
      }));
      physical += size;
      return {
        season: numbers[index],
        premiereYear: year + index,
        premiereDate: `${year + index}-01-01`,
        episodes,
        episodeCount: size,
      };
    });
    const remote = seasons.flatMap((season) =>
      season.episodes.map((episode) => ({
        ...episode,
        season: season.season,
        embyItemId: `physical-${id}-${episode.number}`,
      })),
    );
    return {
      libraryItemId: id,
      rootId: id,
      rootName: `独立媒体库${id}`,
      embyItemId: `series-${id}`,
      title,
      year,
      tmdbId: 100 + id,
      mediaType: "tv",
      aliases: [],
      contentKind: "animation",
      seasons: numbers,
      seasonDetails: seasons,
      valid: true,
      identityFetchedAt: now,
      identityInventoryComplete: true,
      remoteInventory: remote,
      episodes: remote.map(({ season, number }) => ({ season, number })),
    };
  };
  const original = make(1, "星河英雄", 0, [1, 2], [6, 6], 2010);
  // The other physical library uses season numbers absent from the primary work.
  const sequel = make(2, "星河英雄：续篇", 12, [7, 8], [4, 8], 2020);
  const inventory = [original, sequel];
  const match = () => matchTencentSeriesSmart(work, inventory, createTencentMatchIndex(inventory, [], [work], now));
  const availability = () => tencentAvailability(work, match(), inventory, true, settings, now);
  return { work, inventory, original, sequel, match, availability };
}

describe("smart adapter cross-work mapping and actual inventory linkage", () => {
  it("keeps a newer local scan authoritative, requests only the invalidated snapshot, then publishes the actual missing episode", async () => {
    const { work, original, sequel, inventory, match, availability } = fixture();
    const db = createDatabase(":memory:");
    let clock = now - 60_000;
    const oldSnapshots = new Map(inventory.map((item) => [item.libraryItemId, structuredClone(item.remoteInventory!)]));
    try {
      await refreshTencentIdentity(
        db.db,
        inventory,
        async (item) => ({
          seasons: structuredClone(item.seasonDetails!),
          contentKind: "animation",
          inventoryComplete: true,
          inventory: oldSnapshots.get(item.libraryItemId)!,
        }),
        () => clock,
        new AbortController().signal,
        (write) => write(),
      );
      Object.assign(sequel, { inventoryScannedAt: now - 30_000 });
      sequel.episodes = sequel.episodes.filter((episode) => episode.number !== 6);
      applyTencentIdentityCache(db.db, inventory, now);
      expect(sequel.remoteInventory).toBeUndefined();
      expect(sequel.seasonDetails?.length).toBe(2);
      expect(tencentLocalEpisodes(sequel, now).some((episode) => episode.number === 6)).toBe(false);
      expect(tencentIdentityDue(db.db, [work], inventory, now).map((item) => item.libraryItemId)).toEqual([2]);
      expect(match().state).toBe("ambiguous");
      expect(availability().missingEpisodes).toEqual([]);
      clock = now;
      await refreshTencentIdentity(
        db.db,
        [sequel],
        async (item) => ({
          seasons: structuredClone(item.seasonDetails!),
          contentKind: "animation",
          inventoryComplete: true,
          inventory: oldSnapshots.get(2)!.filter((episode) => episode.number !== 6),
        }),
        () => clock,
        new AbortController().signal,
        (write) => write(),
      );
      applyTencentIdentityCache(db.db, inventory, now);
      expect(hasFreshTencentInventory(original, now)).toBe(true);
      expect(hasFreshTencentInventory(sequel, now)).toBe(true);
      expect(match().state).toBe("matched");
      expect(availability().missingEpisodes.map((episode) => episode.number)).toEqual([18]);
      expect(tencentIdentityDue(db.db, [work], inventory, now)).toEqual([]);
    } finally {
      db.close();
    }
  });
  it("keeps each segment bound to its actual Series ID, root and independently available season", () => {
    const { match, availability } = fixture();
    const result = match();
    expect(result).toMatchObject({ state: "matched", method: "cross_work_episode_identity" });
    expect(result.segments).toEqual([
      expect.objectContaining({
        libraryItemId: 1,
        season: 1,
        embyItemId: "series-1",
        rootName: "独立媒体库1",
        available: true,
        sourceStart: 1,
        sourceEnd: 6,
      }),
      expect.objectContaining({
        libraryItemId: 1,
        season: 2,
        embyItemId: "series-1",
        available: true,
        sourceStart: 7,
        sourceEnd: 12,
      }),
      expect.objectContaining({
        libraryItemId: 2,
        season: 7,
        embyItemId: "series-2",
        rootName: "独立媒体库2",
        available: true,
        sourceStart: 13,
        sourceEnd: 16,
        episodeOffset: -12,
      }),
      expect.objectContaining({
        libraryItemId: 2,
        season: 8,
        embyItemId: "series-2",
        available: true,
        sourceStart: 17,
        sourceEnd: 24,
        episodeOffset: -12,
      }),
    ]);
    expect(availability()).toMatchObject({ status: "available", missingEpisodes: [] });
    expect(availability().localEpisodeNumbers).toEqual(Array.from({ length: 24 }, (_, index) => index + 1));
  });
  it("uses the fresh complete remote snapshot to report exactly one true internal missing episode, despite stale scanner stock", () => {
    const { sequel, match, availability } = fixture();
    // The scanner still holds E6, but the authoritative complete remote response no longer has it.
    expect(sequel.episodes).toContainEqual({ season: 8, number: 6 });
    sequel.remoteInventory = sequel.remoteInventory!.filter((episode) => episode.number !== 6);
    expect(match().state).toBe("matched");
    expect(availability().status).toBe("missing_episodes");
    expect(availability().missingEpisodes.map((episode) => episode.number)).toEqual([18]);
    expect(availability().localEpisodeNumbers).toHaveLength(23);
  });
  it.each([15 * 60_000, 16 * 60_000])(
    "does not regress a stale full snapshot aged %s into a single-season match or a missing title",
    (age) => {
      const { work, original, sequel, match, availability } = fixture();
      sequel.seasonDetails!.forEach((season) =>
        season.episodes!.forEach((episode) => {
          episode.title = `第${episode.number}集`;
        }),
      );
      // Demonstrate that premiere-only matching would select a single season without adapter protection.
      expect(inferTencentSmartMatch(smartWorkOf(work), [sequel]).state).toBe("matched");
      original.identityFetchedAt = now - age;
      sequel.identityFetchedAt = now - age;
      expect(match()).toMatchObject({ state: "ambiguous", method: "cross_work_pending" });
      expect(availability().status).not.toBe("missing_title");
      expect(availability().missingEpisodes).toEqual([]);
    },
  );
  it("waits if one work's complete snapshot is stale instead of attributing its range to the fresh work", () => {
    const { original, match, availability } = fixture();
    original.identityFetchedAt = now - 16 * 60_000;
    expect(match().state).toBe("ambiguous");
    expect(availability().missingEpisodes).toEqual([]);
  });
  it("rejects a recently fetched remote snapshot when a newer local inventory scan has completed", () => {
    const { original, match, availability } = fixture();
    original.identityFetchedAt = now - 60_000;
    Object.assign(original, { inventoryScannedAt: now - 30_000 });
    expect(hasFreshTencentInventory(original, now)).toBe(false);
    expect(match().state).toBe("ambiguous");
    expect(availability().missingEpisodes).toEqual([]);
    original.identityFetchedAt = now - 10_000;
    expect(hasFreshTencentInventory(original, now)).toBe(true);
    expect(match().state).toBe("matched");
    expect(availability().status).toBe("available");
  });
  it("keeps a partial or future-dated snapshot in verification rather than proving full cross-work coverage", () => {
    const { original, match, availability } = fixture();
    original.identityInventoryComplete = false;
    expect(match().state).toBe("ambiguous");
    original.identityInventoryComplete = true;
    original.identityFetchedAt = now + 1;
    expect(match().state).toBe("ambiguous");
    expect(availability().missingEpisodes).toEqual([]);
  });
  it("does not use other segments' active roots to conceal an unavailable target library", () => {
    const { sequel, match, availability } = fixture();
    sequel.valid = false;
    expect(
      match()
        .segments?.filter((segment) => segment.libraryItemId === 2)
        .every((segment) => segment.available === false),
    ).toBe(true);
    expect(availability().missingEpisodes).toEqual([]);
  });
});
