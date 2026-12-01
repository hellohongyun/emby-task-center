import { describe, expect, it } from "vitest";
import { inferTencentSmartMatch } from "./smart-match";
import { discoverTencentSmartCandidates } from "./smart-match-title";
import type { SmartMatchCandidate, SmartMatchWork } from "./smart-match-types";

function fixture() {
  const source: SmartMatchWork = {
    title: "灵狐传之天外归来",
    year: 2022,
    tmdbId: null,
    premiereDate: "2022-07-31",
    contentKind: "animation",
    episodes: [1000, 1200, 900, 800, 1300].map((durationSeconds, i) => ({
      number: i + 1,
      title: `灵狐传之天外归来 第${i + 1}集`,
      durationSeconds,
    })),
  };
  const candidate: SmartMatchCandidate = {
    libraryItemId: 1,
    embyItemId: "series",
    title: "刺客灵狐传",
    year: 2018,
    tmdbId: 100,
    contentKind: "animation",
    aliases: [],
    seasons: [1, 2],
    seasonDetails: [
      {
        season: 2,
        premiereDate: "2022-07-31",
        episodes: source.episodes.map((episode, i) => ({
          ...episode,
          title: `独立剧情故事${String.fromCharCode(0x4e00 + i)}`,
          durationSeconds: episode.durationSeconds! + 1,
        })),
      },
    ],
  };
  return { source, candidate };
}
describe("safe discovery of added-prefix aliases", () => {
  it("discovers a meaningful suffix stem but proves a unique exact date and independently timed consecutive sequence", () => {
    const { source, candidate } = fixture();
    expect(discoverTencentSmartCandidates(source, [candidate])).toEqual([candidate]);
    expect(inferTencentSmartMatch(source, [candidate])).toMatchObject({
      state: "matched",
      season: 2,
      episodeOffset: 0,
      method: "season_premiere_runtime",
    });
  });
  it("does not use a date alone, a year alone or fewer than three runtime samples", () => {
    const { source, candidate } = fixture();
    expect(inferTencentSmartMatch({ ...source, premiereDate: null }, [candidate]).state).toBe("ambiguous");
    candidate.seasonDetails![0].episodes = candidate.seasonDetails![0].episodes!.slice(0, 2);
    expect(inferTencentSmartMatch(source, [candidate]).state).toBe("ambiguous");
    for (const episode of source.episodes) episode.durationSeconds = undefined;
    expect(inferTencentSmartMatch(source, [candidate]).state).toBe("ambiguous");
  });
  it("requires eighty percent agreement, three consecutive matches, unique season date and unambiguous numbering", () => {
    for (const mode of ["runtime", "date", "duplicate", "season", "run"]) {
      const { source, candidate } = fixture();
      const season = candidate.seasonDetails![0];
      if (mode === "runtime") season.episodes![0].durationSeconds = season.episodes![1].durationSeconds = 100;
      if (mode === "date") candidate.seasonDetails!.push({ ...season, season: 1 });
      if (mode === "duplicate") season.episodes!.push({ ...season.episodes![0] });
      if (mode === "season") source.title = "灵狐传 第1季";
      if (mode === "run") season.episodes = season.episodes!.filter((episode) => episode.number % 2 === 1);
      expect(inferTencentSmartMatch(source, [candidate]).state, mode).not.toBe("matched");
    }
  });
  it("does not override provider identity or version conflicts and does not choose one of two equal candidates", () => {
    const { source, candidate } = fixture();
    expect(inferTencentSmartMatch({ ...source, tmdbId: 999 }, [candidate]).state).not.toBe("matched");
    expect(inferTencentSmartMatch(source, [{ ...candidate, contentKind: "live_action" }]).state).not.toBe("matched");
    expect(
      inferTencentSmartMatch(source, [candidate, { ...candidate, libraryItemId: 2, embyItemId: "other" }]).state,
    ).toBe("ambiguous");
  });
  it("never matches a merely added-prefix name using same-year single-season shortcuts", () => {
    const { source, candidate } = fixture();
    candidate.year = 2022;
    candidate.seasons = [2];
    candidate.seasonDetails![0].episodes = [];
    expect(inferTencentSmartMatch(source, [candidate]).state).toBe("ambiguous");
    expect(discoverTencentSmartCandidates({ ...source, title: "灵狐" }, [candidate])).toEqual([]);
  });
});
