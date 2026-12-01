import { describe, expect, it } from "vitest";
import { inferTencentSmartMatch, type SmartMatchCandidate, type SmartMatchWork } from "./smart-match";

const episodes = ["觉醒武魂 先天满魂力", "小舞初现 柔骨魅兔", "七宝琉璃 初现光芒"].map((subtitle, index) => ({
  number: index + 1,
  subtitle,
  durationSeconds: 1200,
}));
const annual: SmartMatchWork = {
  title: "山海纪第七季",
  year: 2026,
  tmdbId: null,
  premiereDate: "2026-11-29",
  contentKind: "animation",
  episodes,
  verifiedRelatedSeasons: [{ season: 1, embyItemId: "parent001", premiereDate: "2019-01-27" }],
};
const parent: SmartMatchCandidate = {
  libraryItemId: 1,
  rootId: 1,
  embyItemId: "parent001",
  title: "山海纪",
  year: 2019,
  tmdbId: 100,
  aliases: [],
  seasons: [1, 2, 3, 4, 5, 6],
  contentKind: "animation",
  seasonDetails: [1, 2, 3, 4, 5, 6].map((season) => ({
    season,
    premiereDate: `${2018 + season}-01-27`,
    premiereYear: 2018 + season,
  })),
};

describe("automatic parent series identity and logical missing seasons", () => {
  it("identifies an explicit next season through a previously verified group anchor without substituting the old season", () => {
    expect(inferTencentSmartMatch(annual, [parent])).toMatchObject({
      state: "matched",
      libraryItemId: 1,
      season: 7,
      seasonMissing: true,
      episodeOffset: 0,
      method: "explicit_missing_season",
    });
  });
  it("does not mistake a missing scan season for proven absence without parent identity evidence", () => {
    expect(inferTencentSmartMatch({ ...annual, verifiedRelatedSeasons: undefined }, [parent]).state).toBe("ambiguous");
    expect(
      inferTencentSmartMatch({ ...annual, verifiedRelatedSeasons: [{ season: 1, embyItemId: "another-parent" }] }, [
        parent,
      ]).state,
    ).toBe("ambiguous");
  });
  it("does not assume arbitrary distant season numbers from a title", () => {
    expect(inferTencentSmartMatch({ ...annual, title: "山海纪第九十九季" }, [parent]).state).toBe("ambiguous");
  });
  it("does not assign an explicitly missing season to a standalone previous-season work", () => {
    expect(inferTencentSmartMatch(annual, [{ ...parent, title: "山海纪第六季", seasons: [1] }]).state).toBe(
      "ambiguous",
    );
  });
  it("accepts a confirmed parent TMDB identity without inventing a navigation anchor", () => {
    expect(
      inferTencentSmartMatch({ ...annual, tmdbId: 100, verifiedRelatedSeasons: undefined }, [parent]),
    ).toMatchObject({ state: "matched", season: 7, seasonMissing: true });
  });
});

describe("layered entity discovery and corroborated approximate episode evidence", () => {
  const source: SmartMatchWork = {
    title: "魂师大陆",
    year: 2018,
    tmdbId: null,
    premiereDate: "2018-01-20",
    contentKind: "animation",
    episodes,
    relatedTitles: ["魂师大陆之绝世传承"],
  };
  const animation: SmartMatchCandidate = {
    libraryItemId: 1,
    rootId: 1,
    embyItemId: "animation001",
    title: "魂师大陆",
    year: 2018,
    tmdbId: 76572,
    aliases: [],
    seasons: [1],
    contentKind: "animation",
    seasonDetails: [
      {
        season: 1,
        premiereDate: "2018-01-13",
        premiereYear: 2018,
        episodes: episodes.map((episode) => ({
          number: episode.number,
          title: episode.number === 1 ? "觉醒魂力 先天满魂力" : episode.subtitle,
          durationSeconds: 1240,
        })),
      },
    ],
  };
  const live: SmartMatchCandidate = {
    ...animation,
    libraryItemId: 2,
    embyItemId: "live001",
    tmdbId: 112202,
    year: 2021,
    contentKind: "unknown",
    seasonDetails: [{ season: 1, premiereDate: "2021-02-05", premiereYear: 2021 }],
  };
  const sequel: SmartMatchCandidate = {
    ...animation,
    libraryItemId: 3,
    embyItemId: "sequel001",
    title: "魂师大陆之绝世传承",
    year: 2023,
    tmdbId: 228429,
    seasonDetails: [{ season: 1, premiereDate: "2023-06-24", premiereYear: 2023 }],
  };
  it("prefers a direct original entity over an excluded live adaptation and navigation-only sequel", () => {
    const result = inferTencentSmartMatch(source, [animation, live, sequel]);
    expect(result).toMatchObject({
      state: "matched",
      libraryItemId: 1,
      season: 1,
      episodeOffset: 0,
      method: "episode_titles_approx",
    });
    expect(result.evidence.join(" ")).toContain("近似");
  });
  it("requires independent duration or original-date support for near episode titles", () => {
    const unsupported = {
      ...source,
      episodes: source.episodes.map((episode) => ({ ...episode, durationSeconds: undefined })),
    };
    expect(inferTencentSmartMatch(unsupported, [animation]).state).toBe("ambiguous");
  });
  it("does not infer a direct entity from only a similarly named sequel in navigation", () => {
    const result = inferTencentSmartMatch({ ...source, relatedTitles: [sequel.title], premiereDate: null }, [sequel]);
    expect(result.state).toBe("ambiguous");
  });
  it("does not let a seven-day platform premiere difference defeat three consecutive proven episode identities", () => {
    expect(inferTencentSmartMatch(source, [animation])).toMatchObject({ state: "matched", season: 1 });
    expect(inferTencentSmartMatch({ ...source, premiereDate: "2022-01-20" }, [animation]).state).toBe("ambiguous");
  });
});
