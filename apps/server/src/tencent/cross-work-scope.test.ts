import { expect, it } from "vitest";
import type { StoredWork } from "./store";
import type { InventoryCandidate } from "./match";
import { createTencentMatchIndex, matchTencentWork } from "./match";
import { tencentAvailability } from "./availability";

const now = Date.parse("2026-11-30T00:00:00Z"),
  at = new Date(now).toISOString();
function fixture() {
  const work: StoredWork = {
    details: {
      id: "cover",
      title: "星旅远征",
      year: 2026,
      premiereDate: "2026-01-01",
      tmdbId: null,
      posterUrl: null,
      overview: "",
      releaseState: "released",
      episodesComplete: true,
      totalEpisodes: 6,
      updateText: null,
      episodes: [1, 2, 3, 4, 5, 6].map((number) => ({
        id: `video${number}`,
        number,
        title: `第${number}集`,
        access: "vip",
        availableAt: null,
        durationSeconds: 1200,
      })),
    },
    firstSeenAt: at,
    lastSeenAt: at,
    detailAttemptAt: at,
    detailFetchedAt: at,
    detailError: null,
    episodeFirstSeen: {},
    ranks: [],
    binding: { mode: "auto", episodeOffset: 0 },
  };
  const item = (id: number, title: string, year: number): InventoryCandidate => ({
    libraryItemId: id,
    rootId: id,
    rootName: `动画库${id}`,
    embyItemId: `series${id}`,
    title,
    year,
    tmdbId: id,
    seasons: [1],
    aliases: [],
    contentKind: "animation",
    valid: true,
    episodes: [1, 2, 3, 4, 5].map((number) => ({ season: 1, number })),
    identityFetchedAt: now,
    identityInventoryComplete: true,
    remoteInventory: [1, 2, 3, 4, 5].map((number) => ({
      season: 1,
      number,
      title: `第${number}集`,
      durationSeconds: 1200,
    })),
    seasonDetails: [
      {
        season: 1,
        premiereYear: year,
        premiereDate: `${year}-01-01`,
        episodes: [1, 2, 3, 4, 5].map((number) => ({ number, title: `第${number}集`, durationSeconds: 1200 })),
      },
    ],
  });
  const original = item(1, "星旅", 2000),
    sequel = item(2, "星旅：远征", 2026);
  const inventory = [original, sequel];
  const match = () => matchTencentWork(work, inventory, [], createTencentMatchIndex(inventory, [], [work], now));
  return { work, inventory, match };
}
it("reports a missing tail in a verified single work despite other franchise candidates and absent subtitles", () => {
  const { work, inventory, match } = fixture();
  expect(match()).toMatchObject({ state: "matched", libraryItemId: 2, method: "season_premiere_date" });
  const result = tencentAvailability(
    work,
    match(),
    inventory,
    true,
    { enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 },
    now,
  );
  expect(result.status).toBe("missing_episodes");
  expect(result.localEpisodeNumbers).toEqual([1, 2, 3, 4, 5]);
  expect(result.missingEpisodes.map((episode) => episode.number)).toEqual([6]);
});
