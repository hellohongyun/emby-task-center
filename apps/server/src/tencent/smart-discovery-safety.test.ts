import { describe, expect, it } from "vitest";
import { inferTencentSmartMatch } from "./smart-match";
import { discoverTencentSmartCandidates } from "./smart-match-title";
import { composeTencentSmartMatch, type SmartComposeCandidate } from "./smart-compose";
import type { SmartMatchCandidate, SmartMatchWork } from "./smart-match-types";

function fixture() {
  const work: SmartMatchWork = {
    title: "长空行之归途",
    year: 2020,
    tmdbId: null,
    premiereDate: "2020-01-01",
    contentKind: "animation",
    episodes: Array.from({ length: 8 }, (_, index) => ({
      number: index + 1,
      title: `长空行之归途 第${index + 1}话`,
      durationSeconds: 900 + index * 53,
    })),
  };
  const candidate: SmartMatchCandidate = {
    libraryItemId: 1,
    rootId: 1,
    embyItemId: "series1",
    title: "游侠长空行",
    year: 2018,
    tmdbId: 100,
    aliases: [],
    seasons: [1, 2],
    contentKind: "animation",
    seasonDetails: [
      { season: 1, premiereDate: "2018-01-01", premiereYear: 2018, episodes: [] },
      {
        season: 2,
        premiereDate: "2020-01-01",
        premiereYear: 2020,
        episodes: work.episodes.map((episode) => ({
          number: episode.number,
          title: `本地故事${episode.number}章`,
          durationSeconds: episode.durationSeconds! + 2,
        })),
      },
    ],
  };
  return {
    work,
    candidate,
    season: candidate.seasonDetails![1],
    match: () => inferTencentSmartMatch(work, [candidate]),
  };
}

describe("weak prefix aliases require independent identity evidence", () => {
  it("discovers a mother work without declaring suffix words an authoritative alias", () => {
    const { work, candidate } = fixture();
    expect(discoverTencentSmartCandidates(work, [candidate])).toEqual([candidate]);
    candidate.seasonDetails = [];
    expect(inferTencentSmartMatch(work, [candidate]).state).toBe("ambiguous");
  });
  it("automatically selects the uniquely dated season with a verified consecutive runtime sequence", () => {
    expect(fixture().match()).toMatchObject({
      state: "matched",
      season: 2,
      episodeOffset: 0,
      method: "season_premiere_runtime",
      confidence: "high",
    });
  });
  it.each(["missing source date", "year only", "wrong date", "different year"])(
    "rejects %s as weak identity",
    (kind) => {
      const { work, season, match } = fixture();
      if (kind === "missing source date") work.premiereDate = null;
      if (kind === "year only") season.premiereDate = null;
      if (kind === "wrong date") season.premiereDate = "2020-01-02";
      if (kind === "different year") work.year = 2021;
      expect(match().state).not.toBe("matched");
    },
  );
  it.each(["wrong runtimes", "only two", "scattered evidence", "unknown runtimes"])("rejects %s", (kind) => {
    const { season, match } = fixture();
    for (const episode of season.episodes!) {
      if (kind === "wrong runtimes") episode.durationSeconds = 5000;
      if (kind === "only two" && episode.number > 2) episode.durationSeconds = null;
      if (kind === "scattered evidence" && ![1, 3, 5, 7].includes(episode.number)) episode.durationSeconds = null;
      if (kind === "unknown runtimes") episode.durationSeconds = null;
    }
    expect(match().state).not.toBe("matched");
  });
  it("checks the whole comparable sequence rather than accepting an isolated three-episode coincidence", () => {
    const { season, match } = fixture();
    season
      .episodes!.filter((episode) => episode.number > 3)
      .forEach((episode) => {
        episode.durationSeconds = 5000;
      });
    expect(match().state).not.toBe("matched");
  });
  it("rejects duplicate dates, duplicate episode numbers and explicit conflicting season numbers", () => {
    for (const kind of ["dates", "episodes", "season"]) {
      const { work, candidate, season, match } = fixture();
      if (kind === "dates") candidate.seasonDetails![0].premiereDate = "2020-01-01";
      if (kind === "episodes") season.episodes!.push({ ...season.episodes![0] });
      if (kind === "season") work.title += " 第三季";
      expect(match().state, kind).not.toBe("matched");
    }
  });
  it("does not resolve conflicting providers, motion comics or duplicate compatible versions by runtime", () => {
    for (const kind of ["provider", "version", "duplicate"]) {
      const { work, candidate } = fixture();
      if (kind === "provider") work.tmdbId = 999;
      if (kind === "version") candidate.title += " 动态漫";
      const candidates =
        kind === "duplicate" ? [candidate, { ...candidate, libraryItemId: 2, rootId: 2 }] : [candidate];
      expect(inferTencentSmartMatch(work, candidates).state, kind).not.toBe("matched");
    }
  });
  it("does not recall arbitrary prefixes or short common words", () => {
    const { work, candidate } = fixture();
    candidate.title = "长空行传说";
    expect(discoverTencentSmartCandidates(work, [candidate])).toEqual([]);
    work.title = "长空之归途";
    candidate.title = "游侠长空";
    expect(discoverTencentSmartCandidates(work, [candidate])).toEqual([]);
  });
});

it("cross-work composition cannot bypass a direct reliable provider identity conflict", () => {
  const { work, candidate, season } = fixture();
  work.title = candidate.title;
  work.tmdbId = 999;
  work.episodes.forEach((episode, index) => {
    episode.subtitle = `正片独立故事${index + 1}章`;
  });
  season.episodes!.forEach((episode, index) => {
    episode.title = work.episodes[index].subtitle;
  });
  const remote: SmartComposeCandidate = {
    ...candidate,
    identityInventoryComplete: true,
    remoteInventory: season.episodes!.map((episode) => ({ ...episode, season: 2 })),
  };
  expect(composeTencentSmartMatch(work, [remote])?.state).not.toBe("matched");
});
