import { expect, it } from "vitest";
import { matchTencentSeriesSmart } from "./smart-adapter";
import { createTencentMatchIndex, type InventoryCandidate } from "./match";
import { tencentAvailability } from "./availability";
import type { StoredWork } from "./store";

it("keeps a proven single-work match when its final episode is genuinely missing despite related candidates", () => {
  const now = Date.parse("2026-11-30T02:00:00Z"),
    at = new Date(now).toISOString();
  const stories = ["山门风云突变", "剑阁初试锋芒", "古城风起云涌", "长夜暗流汹涌", "山河旧梦重现", "天地万象归一"];
  const work: StoredWork = {
    details: {
      id: "tail-source",
      title: "山川天地",
      year: 2022,
      premiereDate: "2022-01-01",
      tmdbId: null,
      posterUrl: null,
      overview: "",
      releaseState: "released",
      episodesComplete: true,
      totalEpisodes: 6,
      updateText: "全6集",
      episodes: stories.map((subtitle, index) => ({
        id: `video${index + 1}`,
        number: index + 1,
        title: `第${index + 1}集`,
        subtitle,
        durationSeconds: 1200,
        access: "vip",
        availableAt: null,
      })),
    },
    ranks: [],
    firstSeenAt: at,
    lastSeenAt: at,
    detailFetchedAt: at,
    detailAttemptAt: at,
    detailError: null,
    episodeFirstSeen: {},
    binding: { mode: "auto", episodeOffset: 0 },
  };
  const episodes = stories
    .slice(0, 5)
    .map((title, index) => ({ season: 1, number: index + 1, title, durationSeconds: 1210 }));
  const main: InventoryCandidate = {
    libraryItemId: 1,
    embyItemId: "main-series",
    rootId: 1,
    rootName: "动漫",
    title: "山川天地",
    year: 2022,
    tmdbId: 100,
    mediaType: "tv",
    aliases: [],
    contentKind: "animation",
    valid: true,
    seasons: [1],
    episodes: episodes.map(({ season, number }) => ({ season, number })),
    identityInventoryComplete: true,
    identityFetchedAt: now,
    remoteInventory: episodes,
    seasonDetails: [{ season: 1, premiereDate: "2022-01-01", premiereYear: 2022, episodes }],
  };
  const related: InventoryCandidate = {
    ...main,
    libraryItemId: 2,
    embyItemId: "other-series",
    title: "山川天地：前传",
    year: 2024,
    tmdbId: 200,
    seasonDetails: [
      {
        season: 1,
        premiereDate: "2024-01-01",
        premiereYear: 2024,
        episodes: [{ number: 1, title: "另一个篇章", durationSeconds: 1200 }],
      },
    ],
    remoteInventory: [{ season: 1, number: 1, title: "另一个篇章", durationSeconds: 1200 }],
    episodes: [{ season: 1, number: 1 }],
  };
  const inventory = [main, related],
    match = matchTencentSeriesSmart(work, inventory, createTencentMatchIndex(inventory, [], [work], now));
  expect(match).toMatchObject({ state: "matched", method: "episode_titles", libraryItemId: 1, season: 1 });
  const result = tencentAvailability(
    work,
    match,
    inventory,
    true,
    { enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 },
    now,
  );
  expect(result.status).toBe("missing_episodes");
  expect(result.missingEpisodes.map((episode) => episode.number)).toEqual([6]);
});
