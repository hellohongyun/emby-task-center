import { describe, expect, it } from "vitest";
import { inferTencentSmartMatch, type SmartMatchWork, type SmartMatchCandidate } from "./smart-match";
import { detectTencentSmartMatchConflicts } from "./smart-match-conflicts";

const titles = ["山门风云突变", "剑阁初试锋芒", "古城风起云涌", "长夜暗流汹涌", "山河旧梦重现", "天地万象归一"];
const source = (numbers = [1, 2, 3]): SmartMatchWork => ({
  title: "星河年番",
  year: 2022,
  tmdbId: null,
  contentKind: "animation",
  episodes: numbers.map((number, index) => ({ number, subtitle: titles[index], durationSeconds: 1200 })),
});
const target = (offset = 0): SmartMatchCandidate => ({
  libraryItemId: 1,
  rootId: 1,
  embyItemId: "series1",
  title: "星河",
  aliases: [],
  year: 2017,
  tmdbId: null,
  seasons: [1, 5],
  contentKind: "animation",
  seasonDetails: [
    { season: 1, premiereYear: 2017 },
    {
      season: 5,
      premiereYear: 2022,
      episodes: [1, 2, 3].map((number, index) => ({
        number: number + offset,
        title: titles[index],
        durationSeconds: 1230,
      })),
    },
  ],
});

describe("smart episode evidence and source interval boundaries", () => {
  it("infers offset from at least three consecutive distinctive episode subtitles", () => {
    expect(inferTencentSmartMatch(source([101, 102, 103]), [target()])).toMatchObject({
      state: "matched",
      season: 5,
      episodeOffset: -100,
      method: "episode_titles",
    });
  });
  it("does not treat paid availability dates as premiere dates", () => {
    const input = {
      ...source(),
      episodes: source().episodes.map((episode) => ({ ...episode, availableAt: "2099-01-01" })),
    };
    expect(inferTencentSmartMatch(input, [target()])).toMatchObject({ state: "matched", season: 5 });
  });
  it("does not derive offset from sparse nonconsecutive titles or generic episode numbers", () => {
    expect(inferTencentSmartMatch(source([101, 104, 109]), [target()]).state).toBe("ambiguous");
    const input = source([101, 102, 103]);
    input.episodes = input.episodes.map((episode) => ({ number: episode.number, title: `第${episode.number}集` }));
    expect(inferTencentSmartMatch(input, [target()]).state).toBe("ambiguous");
  });
  it("does not accept reused repeated titles as independent alignment evidence", () => {
    const input = source([101, 102, 103]);
    input.episodes = input.episodes.map((episode) => ({ ...episode, subtitle: "主角修炼之路" }));
    const candidate = target();
    candidate.seasonDetails![1].episodes!.forEach((episode) => {
      episode.title = "主角修炼之路";
    });
    expect(inferTencentSmartMatch(input, [candidate]).state).toBe("ambiguous");
  });
  it("does not use preview-length or conflicting original air dates as title anchors", () => {
    const input = source([101, 102, 103]);
    input.episodes = input.episodes.map((episode) => ({ ...episode, durationSeconds: 90, airDate: "2022-07-31" }));
    expect(inferTencentSmartMatch(input, [target()]).state).toBe("ambiguous");
    const dated = target();
    dated.seasonDetails![1].episodes!.forEach((episode) => {
      episode.airDate = "2017-01-07";
    });
    input.episodes.forEach((episode) => {
      episode.durationSeconds = 1200;
    });
    expect(inferTencentSmartMatch(input, [dated]).state).toBe("ambiguous");
  });
  it("maps continuous source numbers across seasons only with evidence for each season and verified boundaries", () => {
    const input = source([1, 2, 3, 4, 5, 6]);
    const candidate = target();
    candidate.seasons = [1, 2];
    candidate.seasonDetails = [
      { season: 1, episodeCount: 3, episodes: [1, 2, 3].map((number, index) => ({ number, title: titles[index] })) },
      {
        season: 2,
        episodeCount: 3,
        episodes: [1, 2, 3].map((number, index) => ({ number, title: titles[index + 3] })),
      },
    ];
    const result = inferTencentSmartMatch(input, [candidate]);
    expect(result.state).toBe("matched");
    expect(result.segments).toEqual([
      { libraryItemId: 1, season: 1, sourceStart: 1, sourceEnd: 3, episodeOffset: 0 },
      { libraryItemId: 1, season: 2, sourceStart: 4, sourceEnd: 6, episodeOffset: -3 },
    ]);
  });
  it("keeps unexplained cross-season gaps ambiguous", () => {
    const input = source([1, 2, 3, 8, 9, 10]);
    const candidate = target();
    candidate.seasons = [1, 2];
    candidate.seasonDetails = [
      { season: 1, episodeCount: 5, episodes: [1, 2, 3].map((number, index) => ({ number, title: titles[index] })) },
      {
        season: 2,
        episodeCount: 3,
        episodes: [1, 2, 3].map((number, index) => ({ number, title: titles[index + 3] })),
      },
    ];
    expect(inferTencentSmartMatch(input, [candidate]).state).toBe("ambiguous");
  });
  it("detects distinct source chapters claiming the same local season while preserving the original evidence", () => {
    const input = source(),
      candidate = target();
    const result = inferTencentSmartMatch(input, [candidate]);
    const changed = detectTencentSmartMatchConflicts([
      { sourceId: "annual", work: input, candidate, result },
      { sourceId: "origin", work: { ...input, title: "星河缘起" }, candidate, result },
    ]);
    expect(changed.map((entry) => entry.result.state)).toEqual(["ambiguous", "ambiguous"]);
    expect(changed[0].result.evidence.length).toBeGreaterThan(result.evidence.length);
    expect(result.state).toBe("matched");
  });
});
