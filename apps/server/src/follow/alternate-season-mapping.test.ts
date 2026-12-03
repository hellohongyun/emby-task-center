import { describe, expect, it, vi } from "vitest";
import { applyAlternateSeasonMappings } from "./alternate-season-mapping";
import { analyzeFollowSeasons } from "./season-analysis";
import type { EmbyFollowEpisode, FollowSeason, FollowWorkSource } from "./source-types";
import type { FollowAlternateOrder } from "./tmdb-episode-groups";

const airDate = "2020-01-01";
const now = new Date("2026-01-01T12:00:00Z");
const localOrders = [
  { order: 3, numbers: [7, 8, 9] },
  { order: 4, numbers: [10, 11, 12] },
  { order: 5, numbers: [13, 14, 15] },
];

function catalogSeason(seasonNumber: number, count: number): FollowSeason {
  return {
    seasonNumber,
    name: `Season ${seasonNumber}`,
    complete: true,
    episodes: Array.from({ length: count }, (_, index) => ({
      number: index + 1,
      airDate,
      name: `Title ${seasonNumber} ${index + 1}`,
      tmdbEpisodeId: seasonNumber * 100 + index + 1,
    })),
  };
}

function localFile(seasonNumber: number, number: number): EmbyFollowEpisode {
  return {
    seasonNumber,
    number,
    endNumber: null,
    airDate: null,
    name: "",
    path: `/TV/File.S${seasonNumber}E${number}.strm`,
  };
}

function work(): FollowWorkSource {
  return {
    title: "Series",
    mediaType: "tv",
    itemIds: ["series"],
    tmdbId: 123,
    issue: null,
    year: null,
    overview: "",
    status: null,
    series: [
      {
        itemId: "series",
        name: "Series",
        path: null,
        episodes: [
          ...Array.from({ length: 15 }, (_, index) => localFile(1, index + 1)),
          localFile(2, 1),
          ...localOrders.flatMap(({ order, numbers }) => numbers.map((number) => localFile(order, number))),
        ],
      },
    ],
    seasons: [catalogSeason(1, 15), catalogSeason(2, 4)],
  };
}

function alternate(seasonNumber: number, episodeIdOffset = 0): FollowAlternateOrder {
  return {
    groups: localOrders.map(({ order, numbers }) => ({
      order,
      episodes: numbers.map((number) => ({
        seasonNumber,
        number,
        tmdbEpisodeId: seasonNumber * 100 + number + episodeIdOffset,
      })),
    })),
  };
}

describe("alternate Emby season numbering", () => {
  it("validates matching absolute ranges and canonical episode IDs without counting duplicate alternatives", async () => {
    const source = work();
    const load = vi.fn(async () => [alternate(1), alternate(1)]);
    await applyAlternateSeasonMappings(source, load);
    expect(load).toHaveBeenCalledExactlyOnceWith(123);
    const analyzed = analyzeFollowSeasons({ series: source.series, seasons: source.seasons, now });
    expect(analyzed.warning).toBeNull();
    expect(analyzed.seasons).toMatchObject([
      { seasonNumber: 1, status: "complete", owned: 15 },
      { seasonNumber: 2, status: "missing", missing: [2, 3, 4] },
    ]);
    expect(analyzed.mappings.map(({ localSeason, tmdbSeason }) => [localSeason, tmdbSeason])).toEqual([
      [1, 1],
      [2, 2],
      [3, 1],
      [4, 1],
      [5, 1],
    ]);
  });

  it("does not infer an alternate order from a few number matches or inconsistent catalog IDs", async () => {
    const source = work();
    await applyAlternateSeasonMappings(source, async () => [
      { groups: alternate(1).groups.slice(0, 2) },
      alternate(1, 1),
    ]);
    expect(source.series[0]?.alternateSeasons).toBeUndefined();
  });

  it("keeps a competing official placement and a contradictory episode ID unresolved", async () => {
    const source = work();
    source.seasons[1] = catalogSeason(2, 15);
    await applyAlternateSeasonMappings(source, async () => [alternate(1), alternate(2)]);
    expect(source.series[0]?.alternateSeasons).toBeUndefined();

    const row = source.series[0]!.episodes.find((episode) => episode.seasonNumber === 3)!;
    row.tmdbEpisodeId = 207;
    await applyAlternateSeasonMappings(source, async () => [alternate(1)]);
    expect(source.series[0]?.alternateSeasons).toBeUndefined();
  });

  it("does not request supplemental orders for ordinary season numbers or files without matching marks", async () => {
    const source = work();
    source.series[0]!.episodes = source.series[0]!.episodes.map((episode) => ({ ...episode, path: "/unknown.strm" }));
    const load = vi.fn(async () => [alternate(1)]);
    await applyAlternateSeasonMappings(source, load);
    expect(load).not.toHaveBeenCalled();
  });
});
