import { describe, expect, it } from "vitest";
import { analyzeFollowSeasons } from "./season-analysis";
import type { EmbyFollowEpisode, FollowSeason } from "./source-types";

const airDate = "2020-01-01";
const now = new Date("2026-01-01T12:00:00Z");
const summaries = [
  "在出发前的最后一夜，队伍收到一封来自远方灯塔的信，决定绕道前往那片新海域。",
  "风暴让各队失去联络，他们需要穿越潮汐留下的旧隧道，在天亮之前回到城镇。",
  "调查人员终于读懂墙上的符号，发现过去记录着另一艘调查船留下的路线。",
];

function catalog(seasonNumber: number): FollowSeason {
  return {
    seasonNumber,
    name: `Season ${seasonNumber}`,
    episodes: summaries.map((summary, index) => ({
      number: index + 1,
      name: `第 ${index + 1} 集`,
      airDate: index === 0 ? airDate : null,
      ...(seasonNumber === 2 && { overview: summary }),
      tmdbEpisodeId: seasonNumber * 100 + index + 1,
    })),
  };
}

function episode(number: number, fields: Partial<EmbyFollowEpisode> = {}): EmbyFollowEpisode {
  return { seasonNumber: 1, number, name: "", endNumber: null, airDate: null, path: null, ...fields };
}

const analyze = (episodes: EmbyFollowEpisode[]) =>
  analyzeFollowSeasons({
    series: [{ itemId: "series", name: "Series", path: null, episodes }],
    seasons: [catalog(1), catalog(2)],
    now,
  });

describe("episode metadata evidence", () => {
  it("uses distinct matching summaries to verify a locally renumbered season with missing dates", () => {
    const result = analyze(summaries.map((summary, index) => episode(41 + index, { overview: summary })));
    expect(result.mappings[0]).toMatchObject({ localSeason: 1, tmdbSeason: 2 });
    expect(result.seasons[1]).toMatchObject({
      seasonNumber: 2,
      catalogEpisodes: 3,
      catalogOwned: 3,
      aired: 1,
      owned: 1,
    });
  });

  it("can verify a differently numbered season with exact episode provider IDs", () => {
    const result = analyze([episode(1, { tmdbEpisodeId: 201 }), episode(3, { tmdbEpisodeId: 203 })]);
    expect(result.mappings[0]).toMatchObject({ localSeason: 1, tmdbSeason: 2 });
    expect(result.seasons[1]).toMatchObject({ seasonNumber: 2, catalogOwned: 2 });
  });

  it("does not promote repeated synopses on copied rows to independent proof", () => {
    const result = analyze([episode(41, { overview: summaries[0] }), episode(42, { overview: summaries[0] })]);
    expect(result.mappings[0]?.tmdbSeason).toBeNull();
    expect(result.seasons.every(({ missing }) => !missing.length)).toBe(true);
  });

  it("holds a numbered file when distinct synopsis and provider ID disagree across seasons", () => {
    const result = analyze([
      episode(1, { tmdbEpisodeId: 101, overview: summaries[0] }),
      episode(2, { tmdbEpisodeId: 102 }),
      episode(3, { tmdbEpisodeId: 103 }),
    ]);
    expect(result.seasons).toMatchObject([
      { seasonNumber: 1, status: "pending", catalogOwned: 2, missing: [] },
      { seasonNumber: 2, status: "pending", catalogOwned: 0, missing: [] },
    ]);
  });
});
