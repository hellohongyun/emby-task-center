import { describe, expect, it } from "vitest";
import { analyzeFollowSeasons } from "./season-analysis";
import type { EmbyFollowEpisode, EmbyFollowSeries, FollowSeason } from "./source-types";

const past = "2025-05-10";
const future = "2027-01-20";
const now = new Date("2026-12-01T04:00:00Z");

function episode(seasonNumber: number, number: number, changes: Partial<EmbyFollowEpisode> = {}): EmbyFollowEpisode {
  return { seasonNumber, number, name: "", endNumber: null, airDate: null, path: null, ...changes };
}

function series(episodes: EmbyFollowEpisode[], changes: Partial<EmbyFollowSeries> = {}): EmbyFollowSeries {
  return { itemId: "volume", name: "示例剧集", path: null, episodes, ...changes };
}

function catalogue(seasonNumber: number, episodes: Array<[number, string, string | null]>): FollowSeason {
  return { seasonNumber, name: null, episodes: episodes.map(([number, name, airDate]) => ({ number, name, airDate })) };
}

describe("follow episode details", () => {
  it("keeps confirmed directory files and the twenty outside file numbers separate", () => {
    const inEmby = Array.from({ length: 40 }, (_, i) =>
      episode(1, i + 1, {
        path: `D:\\private-catalog\\示例剧集.S01E${i + 1}.strm`,
        airDate: i === 0 ? past : null,
      }),
    );
    const official = catalogue(
      1,
      Array.from({ length: 20 }, (_, i) => [i + 1, "", i === 0 ? past : null]),
    );
    const result = analyzeFollowSeasons({ seasons: [official], series: [series(inEmby)], now }).seasons[0];
    expect(result).toMatchObject({
      status: "catalog_complete",
      aired: 1,
      catalogOwned: 20,
      outsideCatalogCount: 20,
      detailCount: 40,
      missing: [],
    });
    expect(result?.episodeDetails?.[19]).toEqual({
      kind: "catalog",
      status: "owned",
      title: null,
      number: 20,
      airDate: null,
      files: [{ name: "示例剧集.S01E20.strm", localSeason: 1, number: 20, endNumber: null, match: "number" }],
    });
    expect(result?.episodeDetails?.slice(20).map((row) => (row.kind === "local" ? row.file.number : 0))).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 21),
    );
    expect(result?.episodeDetails?.[20]).toMatchObject({ kind: "local", reason: "outside_catalog" });
    expect(JSON.stringify(result)).not.toContain("private-catalog");
  });

  it("shows alternate order provenance and separates aired gaps from scheduled and unknown episodes", () => {
    const result = analyzeFollowSeasons({
      seasons: [
        catalogue(1, [
          [42, "归来", past],
          [43, "两条路", past],
          [44, "下一步", future],
          [45, "无排期", null],
        ]),
        { ...catalogue(2, []), airDate: future },
      ],
      series: [
        series([episode(3, 42, { path: "/media/示例剧集.S03E42.mkv" })], {
          alternateSeasons: new Map([[3, 1]]),
        }),
      ],
      now,
    });
    expect(result.seasons[0]?.episodeDetails).toMatchObject([
      {
        number: 42,
        status: "owned",
        files: [{ name: "示例剧集.S03E42.mkv", localSeason: 3, number: 42, match: "alternate_order" }],
      },
      { number: 43, status: "missing" },
      { number: 44, status: "scheduled", airDate: future },
      { number: 45, status: "unknown_air_date", airDate: null, files: [] },
    ]);
    expect(result.seasons[1]).toMatchObject({ status: "upcoming", premiereDate: future, nextEpisode: null });
    expect(result.seasons[0]).not.toHaveProperty("premiereDate");
  });

  it("preserves the original Emby numbers when metadata establishes a catalogue offset", () => {
    const names = ["从森林来信", "路标坏了", "远处有人在唱歌"];
    const result = analyzeFollowSeasons({
      seasons: [
        catalogue(
          1,
          names.map((name, i) => [i + 1, name, past]),
        ),
      ],
      series: [series(names.map((name, i) => episode(9, i + 41, { name })))],
      now,
    });
    expect(result.seasons[0]?.episodeDetails).toMatchObject([
      { number: 1, files: [{ localSeason: 9, number: 41, match: "metadata" }] },
      { number: 2, files: [{ localSeason: 9, number: 42, match: "metadata" }] },
      { number: 3, files: [{ localSeason: 9, number: 43, match: "metadata" }] },
    ]);
  });

  it("returns unassigned files once and strips stream URLs and query strings", () => {
    const result = analyzeFollowSeasons({
      seasons: [catalogue(1, [[1, "出发", past]]), catalogue(2, [[1, "回来", past]])],
      series: [
        series([
          episode(1, 1, { path: "/media/series.E01.strm?api_key=private-query" }),
          episode(7, 1, { path: "https://user:password@private.example/video/private-id?api_key=private-key" }),
          episode(7, 2, { path: "%68ttps%3A%2F%2Fprivate.example%2Fprivate-id" }),
        ]),
      ],
      now,
    });
    expect(result.seasons[0]?.episodeDetails).toMatchObject([
      { kind: "catalog", status: "owned", files: [{ name: "series.E01.strm" }] },
    ]);
    expect(result.seasons[1]?.episodeDetails).toMatchObject([{ kind: "catalog", status: "pending" }]);
    expect(result.unassignedEpisodes).toMatchObject([
      { kind: "local", reason: "season_unmapped", file: { name: null, localSeason: 7, number: 1 } },
      { kind: "local", reason: "season_unmapped", file: { name: null, localSeason: 7, number: 2 } },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/private|password/);
  });

  it("shows unresolved conflicting identities under the selected season and does not count them as coverage", () => {
    const first = catalogue(1, [
      [1, "出发", past],
      [2, "回来", past],
    ]);
    const second = catalogue(2, [[1, "远行", past]]);
    second.episodes[0]!.tmdbEpisodeId = 987;
    const result = analyzeFollowSeasons({
      seasons: [first, second],
      series: [
        series([
          episode(1, 1, { path: "/media/series.E01.strm" }),
          episode(1, 2, { path: "/media/series.E02.strm", tmdbEpisodeId: 987 }),
        ]),
      ],
      overrides: { "volume:1": 1 },
      now,
    });
    expect(result.seasons[0]?.episodeDetails).toMatchObject([
      { kind: "catalog", number: 1, status: "owned", files: [{ match: "manual" }] },
      { kind: "catalog", number: 2, status: "pending", files: [] },
      { kind: "local", reason: "number_conflict", file: { name: "series.E02.strm", number: 2 } },
    ]);
    expect(result.seasons[1]?.episodeDetails).toMatchObject([{ kind: "catalog", status: "pending", files: [] }]);
  });
});
