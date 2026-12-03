import { describe, expect, it } from "vitest";
import { analyzeFollowSeasons } from "./season-analysis";
import type { EmbyFollowEpisode, EmbyFollowSeries, FollowSeason } from "./source-types";

const checkedAt = new Date("2026-12-02T15:59:59Z");
const earlier = "2026-11-01";

function episode(seasonNumber: number | null, number: number | null, extras: Partial<EmbyFollowEpisode> = {}) {
  return { seasonNumber, number, name: "", endNumber: null, airDate: null, path: null, ...extras };
}

function source(
  itemId: string,
  episodes: EmbyFollowEpisode[],
  extras: Partial<EmbyFollowSeries> = {},
): EmbyFollowSeries {
  return { itemId, name: "同一部剧", path: null, episodes, ...extras };
}

function season(seasonNumber: number, dates: (string | null)[], names: string[] = []): FollowSeason {
  return {
    seasonNumber,
    name: `第 ${seasonNumber} 季`,
    episodes: dates.map((airDate, index) => ({ number: index + 1, name: names[index] ?? "", airDate })),
  };
}

describe("virtual-library whole-series follow", () => {
  it("compares aired episodes per season, deduplicates files and shows the next broadcast rather than a gap", () => {
    const seasons = [
      season(0, [earlier]),
      season(1, [earlier, earlier, earlier]),
      season(2, [earlier, earlier, earlier, earlier]),
      season(3, [earlier, "2026-12-01", "2026-12-02", "2026-12-04"]),
      { ...season(4, []), airDate: "2027-01-01" },
    ];
    const series = [
      source("work", [
        episode(0, null),
        episode(1, 1, { endNumber: 2 }),
        episode(1, 2),
        episode(1, 3),
        episode(2, 2),
        episode(2, 4),
        episode(3, 1),
      ]),
    ];
    const beforeMidnight = analyzeFollowSeasons({ seasons, series, now: checkedAt });
    expect(beforeMidnight.warning).toBeNull();
    expect(beforeMidnight.seasons).toEqual([
      expect.objectContaining({ seasonNumber: 1, aired: 3, owned: 3, status: "complete", missing: [] }),
      expect.objectContaining({ seasonNumber: 2, aired: 4, owned: 2, status: "missing", missing: [1, 3] }),
      expect.objectContaining({
        seasonNumber: 3,
        aired: 2,
        owned: 1,
        status: "missing",
        missing: [2],
        nextEpisode: { number: 3, airDate: "2026-12-02" },
      }),
      expect.objectContaining({ seasonNumber: 4, aired: 0, owned: 0, status: "upcoming", missing: [] }),
    ]);
    const midnight = analyzeFollowSeasons({ seasons, series, now: new Date("2026-12-02T16:00:00Z") });
    expect(midnight.seasons[2]?.missing).toEqual([2, 3]);
    expect(midnight.seasons[2]?.nextEpisode).toEqual({ number: 4, airDate: "2026-12-04" });
  });

  it("groups a plain first-season item and a split item whose folder states the third season", () => {
    const seasons = [season(1, [earlier]), season(2, [earlier, earlier]), season(3, [earlier, earlier])];
    const series = [
      source("first", [episode(1, 1)]),
      source("third", [episode(1, 2, { path: "M:\\同一部剧 第三季\\Season 01\\S01E02.strm" })], {
        path: "M:\\同一部剧 第三季 {tmdb-12345}",
      }),
    ];
    const result = analyzeFollowSeasons({ seasons, series, now: checkedAt });
    expect(result.warning).toBeNull();
    expect(result.mappings).toEqual([
      expect.objectContaining({ itemId: "first", localSeason: 1, tmdbSeason: 1 }),
      expect.objectContaining({ itemId: "third", localSeason: 1, tmdbSeason: 3 }),
    ]);
    expect(result.seasons.map(({ missing }) => missing)).toEqual([[], [1, 2], [1]]);
  });

  it("can identify a shifted season by independent episode titles and safely project a confirmed absolute offset", () => {
    const names = ["森林的来信", "一次不期而遇", "近在眼前", "谁留下了脚印"];
    const seasons = [season(1, [earlier]), season(2, [earlier, earlier, earlier, earlier], names)];
    const series = [
      source("season-1", [episode(1, 1)]),
      source("season-2", [
        episode(1, 105, { name: names[0] }),
        episode(1, 106, { name: `E106 - ${names[1]}` }),
        episode(1, 108, { name: names[3] }),
      ]),
    ];
    const verified = analyzeFollowSeasons({ seasons, series, now: checkedAt });
    expect(verified.mappings[1]?.tmdbSeason).toBe(2);
    expect(verified.seasons[1]).toMatchObject({ status: "missing", missing: [3], owned: 3 });
    const unverified = analyzeFollowSeasons({
      seasons,
      series: [series[0]!, { ...series[1]!, episodes: series[1]!.episodes.slice(0, 2) }],
      now: checkedAt,
    });
    expect(unverified.mappings[1]?.tmdbSeason).toBeNull();
    expect(unverified.seasons[1]).toMatchObject({ status: "pending", missing: [] });
  });

  it("does not count repeated names and replicated episode rows as independent offset anchors", () => {
    const seasons = [
      season(1, [earlier, earlier], ["同名标题", "另一个标题"]),
      season(2, [earlier, earlier, earlier], ["同名标题", "森林的来信", "近在眼前"]),
    ];
    const series = [
      source("absolute", [
        episode(1, 105, { name: "同名标题" }),
        episode(1, 106, { name: "森林的来信" }),
        episode(1, 106, { name: "森林的来信" }),
        episode(1, 107, { name: "近在眼前" }),
      ]),
    ];
    const result = analyzeFollowSeasons({ seasons, series, now: checkedAt });
    expect(result.mappings[0]?.tmdbSeason).toBeNull();
    expect(result.seasons.every(({ missing, status }) => !missing.length && status === "pending")).toBe(true);
  });

  it("holds ambiguous duplicate ordinals for review and then applies a saved mapping", () => {
    const seasons = [season(1, [earlier, earlier]), season(2, [earlier, earlier])];
    const series = [source("a", [episode(1, 1)]), source("b", [episode(1, 2)])];
    const pending = analyzeFollowSeasons({ seasons, series, now: checkedAt });
    expect(pending.mappings.map(({ tmdbSeason }) => tmdbSeason)).toEqual([null, null]);
    expect(pending.seasons.map(({ status }) => status)).toEqual(["pending", "pending"]);
    const verified = analyzeFollowSeasons({ seasons, series, overrides: { "b:1": 2 }, now: checkedAt });
    expect(verified.mappings.map(({ tmdbSeason, manual }) => [tmdbSeason, manual])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(verified.seasons.map(({ missing }) => missing)).toEqual([[2], [1]]);
  });

  it("does not claim a missing episode after an incomplete Emby or TMDB read", () => {
    const seasons = [season(1, [earlier, earlier]), season(2, [earlier])];
    const episodes = [episode(1, 1)];
    const interrupted = analyzeFollowSeasons({
      seasons,
      series: [source("work", episodes, { complete: false })],
      now: checkedAt,
    });
    expect(interrupted.warning).toContain("Emby");
    expect(interrupted.seasons.map(({ status, missing, owned }) => ({ status, missing, owned }))).toEqual([
      { status: "pending", missing: [], owned: 1 },
      { status: "pending", missing: [], owned: 0 },
    ]);
    const invalidCatalog = analyzeFollowSeasons({
      seasons: [{ ...seasons[0]!, complete: false }, seasons[1]!],
      series: [source("work", episodes)],
      now: checkedAt,
    });
    expect(invalidCatalog.seasons[0]).toMatchObject({ status: "pending", missing: [] });
    expect(invalidCatalog.seasons[1]).toMatchObject({ status: "missing", missing: [1] });
  });

  it("ignores invalid or unspecified air dates while retaining a proven gap", () => {
    const seasons = [season(1, [earlier, "2026-02-30", null, "2026-12-04"]), season(2, [earlier, null, "2026-12-09"])];
    const series = [source("work", [episode(1, 1)])];
    const result = analyzeFollowSeasons({ seasons, series, now: checkedAt });
    expect(result.seasons.map(({ aired, missing, status }) => ({ aired, missing, status }))).toEqual([
      { aired: 1, missing: [], status: "pending" },
      { aired: 1, missing: [1], status: "missing" },
    ]);
  });

  it("holds a lone contradictory file season without suppressing an unrelated new-season gap", () => {
    const seasons = [season(1, [earlier]), season(2, [earlier, earlier]), season(3, [earlier])];
    const series = [source("ambiguous", [episode(1, 1, { path: "/files/同一部剧.S02E01.strm" })])];
    const result = analyzeFollowSeasons({ seasons, series, now: checkedAt });
    expect(result.mappings[0]?.tmdbSeason).toBeNull();
    expect(result.seasons.map(({ status, missing }) => [status, missing])).toEqual([
      ["pending", []],
      ["pending", []],
      ["missing", [1]],
    ]);
  });

  it("limits out-of-catalog episode numbers to the season supported by the inventory and its premiere", () => {
    const seasons = [season(1, [earlier]), season(2, ["2026-11-02", null]), season(3, ["2026-11-03"])];
    const series = [source("work", [episode(2, 1, { airDate: "2026-11-02" }), episode(2, 3)])];
    const result = analyzeFollowSeasons({ seasons, series, now: checkedAt });
    expect(result.mappings[0]?.tmdbSeason).toBe(2);
    expect(result.seasons).toMatchObject([
      { seasonNumber: 1, status: "missing", missing: [1] },
      { seasonNumber: 2, status: "pending", owned: 1, missing: [] },
      { seasonNumber: 3, status: "missing", missing: [1] },
    ]);
  });

  it("does not fall back to Emby season 1 against insufficient but consistent evidence of a split season", () => {
    const seasons = [season(1, ["2026-09-01", "2026-09-02"]), season(2, ["2026-10-01", "2026-10-02", "2026-10-03"])];
    const series = [
      source("split", [episode(1, 1, { airDate: "2026-10-01" }), episode(1, 2, { airDate: "2026-10-02" })]),
    ];
    const result = analyzeFollowSeasons({ seasons, series, now: checkedAt });
    expect(result.mappings[0]?.tmdbSeason).toBeNull();
    expect(result.seasons.map(({ status, missing }) => [status, missing])).toEqual([
      ["pending", []],
      ["pending", []],
    ]);
  });

  it("ignores ordinary specials, but lets a numbered Season 0 be reviewed or independently identified", () => {
    const names = ["泉边传来的声音", "重新出发", "把船开走"];
    const seasons = [season(1, [earlier, earlier, earlier], names)];
    const special = source("s00", [episode(0, 1, { path: "/同一部剧/Specials/同一部剧.S00E01.strm" })]);
    const genuine = analyzeFollowSeasons({ seasons, series: [special], now: checkedAt });
    expect(genuine.mappings).toEqual([]);
    expect(genuine.seasons[0]?.missing).toEqual([1, 2, 3]);

    const numbered = source("s00", [episode(0, 1), episode(0, 2)]);
    const pending = analyzeFollowSeasons({ seasons, series: [numbered], now: checkedAt });
    expect(pending.mappings[0]).toMatchObject({ localSeason: 0, tmdbSeason: null });
    expect(pending.seasons[0]).toMatchObject({ status: "pending", missing: [] });
    const manual = analyzeFollowSeasons({ seasons, series: [numbered], overrides: { "s00:0": 1 }, now: checkedAt });
    expect(manual.seasons[0]).toMatchObject({ missing: [3], owned: 2 });

    const evidenced = source("s00", [episode(0, 1, { name: names[0] }), episode(0, 2, { name: names[1] })]);
    const resolved = analyzeFollowSeasons({ seasons, series: [evidenced], now: checkedAt });
    expect(resolved.mappings[0]).toMatchObject({ localSeason: 0, tmdbSeason: 1, manual: false });
    expect(resolved.seasons[0]).toMatchObject({ missing: [3], owned: 2 });
  });

  it("does not assign one Emby ordinal spanning several independently supported TMDB seasons", () => {
    const first = ["第一关", "第二关", "第三关"];
    const second = ["新天地", "点灯人", "天快亮"];
    const seasons = [
      season(
        1,
        first.map(() => earlier),
        first,
      ),
      season(
        2,
        second.map(() => earlier),
        second,
      ),
    ];
    const episodes = [...first, ...second].map((name, index) => episode(1, index + 1, { name }));
    const result = analyzeFollowSeasons({ seasons, series: [source("packed", episodes)], now: checkedAt });
    expect(result.mappings[0]).toMatchObject({ tmdbSeason: null });
    expect(result.seasons.every(({ status, missing }) => status === "pending" && !missing.length)).toBe(true);
  });
});
