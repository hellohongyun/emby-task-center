import { describe, expect, it, vi } from "vitest";
import type { EmbyFollowItem } from "./emby-source";
import type { EmbyFollowEpisode, FollowSeason } from "./source-types";
import { discoverSplitSeasonCatalogs } from "./split-season-catalogs";
import type { TmdbFollowWork } from "./tmdb-source";

const recorded = ["新篇：出航", "越过边境", "再次相逢"];
const airDate = "2024-04-14";
const first: EmbyFollowEpisode = {
  seasonNumber: 1,
  number: 1,
  endNumber: null,
  name: "第一集",
  airDate: "2022-02-12",
  path: "/shows/星海 {tmdb-101}/Season 01/01.mkv",
};
const next = recorded.map((name, index): EmbyFollowEpisode => ({
  seasonNumber: 2,
  number: index + 10,
  endNumber: null,
  name,
  airDate: index === 0 ? airDate : null,
  path: `/shows/星海 {tmdb-101}/Season 02 {tmdb-202}/${index + 10}.mkv`,
}));
const catalogue: FollowSeason = {
  seasonNumber: 1,
  name: "独立篇",
  complete: true,
  episodes: recorded.map((name, index) => ({ number: index + 1, name, airDate: index === 0 ? airDate : null })),
};
const detail: TmdbFollowWork = {
  id: 202,
  title: "星海：新篇",
  originalTitle: "Voyage",
  year: 2024,
  seasons: [{ seasonNumber: 1, name: "独立篇", episodeCount: 3, airDate }],
  status: "Ended",
  overview: "",
};

function settings(episodes: EmbyFollowEpisode[]) {
  const info: EmbyFollowItem = {
    name: "星海",
    originalTitle: "",
    overview: "",
    year: 2022,
    premiereDate: null,
    pathIds: [101],
    providerIds: [101],
    episodePathIds: [101, 202],
    episodePathsAgree: false,
    series: { itemId: "selected", name: "星海", path: "/shows/星海 {tmdb-101}", episodes, complete: true },
  };
  return {
    info,
    primaryTmdbId: 101,
    tmdb: { details: vi.fn().mockResolvedValue(detail), seasons: vi.fn().mockResolvedValue([catalogue]) },
  };
}

describe("standalone catalogues within one selected Emby series", () => {
  it("proves a local Season 2 with absolute numbering against the independent work's own Season 1", async () => {
    const input = settings([first, ...next]);
    expect(await discoverSplitSeasonCatalogs(input)).toEqual([
      { localSeason: 2, tmdb: detail, seasons: [catalogue], episodes: next },
    ]);
    expect(input.tmdb.details).toHaveBeenCalledExactlyOnceWith("tv", 202);
    expect(input.info.series?.episodes).toHaveLength(4);
  });

  it("does not query mixed markers, single-episode candidates, or the same ID on another local season", async () => {
    for (const episodes of [
      [first, next[0]!],
      [first, next[0]!, { ...next[1]!, path: "/shows/星海 {tmdb-101}/11.mkv" }],
      [first, ...next, { ...next[0]!, seasonNumber: 3 }],
      [first, ...next, { ...next[0]!, path: "/shows/星海 {tmdb-909}/10.mkv" }],
    ]) {
      const input = settings(episodes);
      expect(await discoverSplitSeasonCatalogs(input)).toEqual([]);
      expect(input.tmdb.details).not.toHaveBeenCalled();
    }
  });

  it("accepts two corroborated numbering anchors for an exact layout but not an absolute offset", async () => {
    const two = next.slice(0, 2);
    expect(await discoverSplitSeasonCatalogs(settings([first, ...two]))).toEqual([]);
    const numbered = two.map((episode, index) => ({ ...episode, number: index + 1 }));
    expect(await discoverSplitSeasonCatalogs(settings([first, ...numbered]))).toHaveLength(1);
  });

  it("keeps incomplete, wrongly typed catalogue results and metadata with too little evidence out", async () => {
    const different = settings([first, ...next.map((episode) => ({ ...episode, name: "不相关分集" }))]);
    expect(await discoverSplitSeasonCatalogs(different)).toEqual([]);
    const moreSeasons = settings([first, ...next]);
    moreSeasons.tmdb.details.mockResolvedValue({
      ...detail,
      seasons: [...detail.seasons, { ...detail.seasons[0]!, seasonNumber: 2 }],
    });
    expect(await discoverSplitSeasonCatalogs(moreSeasons)).toEqual([]);
    expect(moreSeasons.tmdb.seasons).not.toHaveBeenCalled();
    const partial = settings([first, ...next]);
    partial.tmdb.seasons.mockResolvedValue([{ ...catalogue, complete: false }]);
    expect(await discoverSplitSeasonCatalogs(partial)).toEqual([]);
  });

  it("refuses multiple plausible episode offsets and preserves cancellation", async () => {
    const overlapping = settings([first, ...next]);
    overlapping.tmdb.seasons.mockResolvedValue([
      {
        ...catalogue,
        episodes: [
          { ...catalogue.episodes[0]!, number: 2 },
          ...catalogue.episodes.slice(1).map((episode) => ({ ...episode, number: episode.number + 2 })),
        ],
      },
    ]);
    expect(await discoverSplitSeasonCatalogs(overlapping)).toEqual([]);
    const stopped = settings([first, ...next]);
    const controller = new AbortController();
    stopped.tmdb.details.mockImplementation(() => {
      controller.abort();
      throw new Error("temporary network failure");
    });
    await expect(discoverSplitSeasonCatalogs({ ...stopped, signal: controller.signal })).rejects.toHaveProperty(
      "name",
      "AbortError",
    );
  });
});
