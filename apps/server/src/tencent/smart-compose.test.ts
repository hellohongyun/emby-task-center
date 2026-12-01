import { describe, expect, it } from "vitest";
import { composeTencentSmartMatch, type SmartComposeCandidate } from "./smart-compose";
import { createTencentSmartCandidateIndex, discoverTencentSmartCandidates } from "./smart-match-title";
import type { SmartMatchWork } from "./smart-match-types";

function setup() {
  const stories = Array.from({ length: 24 }, (_, index) => `独立正片故事${String.fromCharCode(0x4e00 + index)}篇章`);
  const work: SmartMatchWork = {
    title: "星河英雄续篇",
    year: 2020,
    tmdbId: 222,
    premiereDate: "2020-01-01",
    contentKind: "animation",
    episodes: stories.map((subtitle, index) => ({ number: index + 1, subtitle, durationSeconds: 1200 })),
  };
  const make = (id: number, title: string, start: number, sizes: number[], year: number): SmartComposeCandidate => {
    let offset = 0;
    const remote: NonNullable<SmartComposeCandidate["remoteInventory"]> = [];
    const seasons = sizes.map((size, index) => {
      const episodes = Array.from({ length: size }, (_, entry) => ({
        number: offset + entry + 1,
        title: stories[start + offset + entry],
        durationSeconds: 1210,
      }));
      offset += size;
      remote.push(...episodes.map((episode) => ({ ...episode, season: index + 1 })));
      return { season: index + 1, episodeCount: size, premiereYear: year, episodes };
    });
    return {
      libraryItemId: id,
      rootId: 1,
      embyItemId: `series${id}`,
      title,
      year,
      tmdbId: id === 1 ? 111 : 222,
      aliases: [],
      contentKind: "animation",
      seasons: seasons.map((season) => season.season),
      seasonDetails: seasons,
      remoteInventory: remote,
      identityInventoryComplete: true,
    };
  };
  const original = make(1, "星河英雄", 0, [6, 6], 2010),
    sequel = make(2, "星河英雄：续篇", 12, [4, 8], 2020);
  return { work, original, sequel };
}

describe("full normalized identity discovery before structured base expansion", () => {
  it("finds an unpunctuated source through the candidate full name and then discovers its explicit base family", () => {
    const { work, original, sequel } = setup();
    const unrelated = { ...original, libraryItemId: 3, title: "星河英雄传说续篇" };
    const index = createTencentSmartCandidateIndex([original, sequel, unrelated]);
    expect(
      discoverTencentSmartCandidates(work, index)
        .map((item) => item.libraryItemId)
        .sort(),
    ).toEqual([1, 2]);
  });
  it("does not expand arbitrary title prefixes without a full normalized name match", () => {
    const { work, original } = setup();
    expect(discoverTencentSmartCandidates(work, [original])).toEqual([]);
  });
});
describe("verified cross-work absolute episode numbering composition", () => {
  it("does not bypass an explicit source identity conflict using a same-full-title candidate", () => {
    const { work, original, sequel } = setup();
    sequel.tmdbId = 999;
    expect(composeTencentSmartMatch(work, [original, sequel])?.state).not.toBe("matched");
  });
  it("composes multiple works and seasons from actual absolute-number bounds despite cover premiere/year differences", () => {
    const { work, original, sequel } = setup();
    const result = composeTencentSmartMatch(work, [original, sequel]);
    expect(result).toMatchObject({ state: "matched", method: "cross_work_episode_identity" });
    expect(result?.segments).toEqual([
      { libraryItemId: 1, season: 1, sourceStart: 1, sourceEnd: 6, episodeOffset: 0 },
      { libraryItemId: 1, season: 2, sourceStart: 7, sourceEnd: 12, episodeOffset: 0 },
      { libraryItemId: 2, season: 1, sourceStart: 13, sourceEnd: 16, episodeOffset: -12 },
      { libraryItemId: 2, season: 2, sourceStart: 17, sourceEnd: 24, episodeOffset: -12 },
    ]);
  });
  it("does not turn an internal real missing episode into an unexplained numbering gap", () => {
    const { work, original, sequel } = setup();
    original.remoteInventory = original.remoteInventory!.filter((episode) => episode.number !== 4);
    original.seasonDetails![0].episodes = original.seasonDetails![0].episodes!.filter(
      (episode) => episode.number !== 4,
    );
    const result = composeTencentSmartMatch(work, [original, sequel]);
    expect(result?.state).toBe("matched");
    expect(result?.segments?.[0]).toMatchObject({ sourceStart: 1, sourceEnd: 6 });
    expect(original.remoteInventory.some((episode) => episode.number === 4)).toBe(false);
  });
  it("accepts enough sparse distributed title anchors for one globally unique absolute offset", () => {
    const { work, original, sequel } = setup();
    for (const episode of work.episodes)
      if (episode.number <= 12 && ![1, 2, 4, 6, 8, 10].includes(episode.number)) episode.subtitle = undefined;
    expect(composeTencentSmartMatch(work, [original, sequel])?.state).toBe("matched");
  });
  it("does not invent a missing season edge from an observed maximum episode number", () => {
    const { work, original, sequel } = setup();
    original.remoteInventory = original.remoteInventory!.filter((episode) => episode.number !== 6);
    original.seasonDetails![0].episodes = original.seasonDetails![0].episodes!.filter(
      (episode) => episode.number !== 6,
    );
    expect(composeTencentSmartMatch(work, [original, sequel])?.state).toBe("ambiguous");
  });
  it("requires an actual complete snapshot rather than trusting partial metadata inventory", () => {
    const { work, original, sequel } = setup();
    original.identityInventoryComplete = false;
    expect(composeTencentSmartMatch(work, [original, sequel])?.state).toBe("ambiguous");
  });
  it("does not resolve conflicting overlapping stock identities by arbitrarily choosing a library", () => {
    const { work, original, sequel } = setup();
    expect(
      composeTencentSmartMatch(work, [original, sequel, { ...original, rootId: 2, libraryItemId: 3 }])?.state,
    ).toBe("ambiguous");
  });
  it("requires temporal corroboration rather than reusing title-only offsets across works", () => {
    const { work, original, sequel } = setup();
    for (const episode of sequel.remoteInventory!) episode.durationSeconds = 90;
    for (const season of sequel.seasonDetails!) for (const episode of season.episodes!) episode.durationSeconds = 90;
    expect(composeTencentSmartMatch(work, [original, sequel])?.state).toBe("ambiguous");
  });
});
