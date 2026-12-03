import { describe, expect, it } from "vitest";
import { mergeDuplicateSeasonSchedule } from "./duplicate-season-schedule";
import type { FollowSeason } from "./source-types";

const today = "2026-12-03";

const stories = [
  { name: "灯塔北面的潮声", overview: "一封从灯塔寄出的信打破了宁静，守塔人决定循着潮声寻找失散多年的朋友。" },
  { name: "学徒在会唱歌的钟楼", overview: "城镇准备为即将回乡的信使举办庆典，年轻的学徒则试着修好一口会唱歌的古钟。" },
  { name: "守护会发光的黑松林", overview: "朋友们为了守护传说中的森林不得不改变原来的行程，结伴沿着山脚的小路回家。" },
  { name: "玻璃桥之下的青色车站", overview: "午夜的火车提前出发，来自山上的旅行者们一路寻找当年写在站牌背面的谜语。" },
];

function catalogue(seasonNumber: number, dates: (string | null)[]): FollowSeason {
  return {
    name: "织梦镇的传说",
    seasonNumber,
    complete: true,
    airDate: dates[0],
    episodes: stories.map((story, index) => ({
      ...story,
      number: index + 1,
      airDate: dates[index] ?? null,
      tmdbEpisodeId: seasonNumber * 1000 + index,
    })),
  };
}

function primary() {
  return catalogue(5, ["2009-06-01", "2009-06-08"]);
}

function alternate(tmdbId = 1234) {
  return { tmdbId, season: catalogue(1, ["2010-01-01", "2010-01-08", "2010-01-15", "2010-01-22"]) };
}

describe("independent TMDB schedule supplementation", () => {
  it("verifies a duplicate numbered catalogue with differing historical dates and keeps authoritative fields", () => {
    const parent = primary();
    const standalone = alternate();
    const cases = [parent, standalone];
    const original = structuredClone(cases);

    const result = mergeDuplicateSeasonSchedule(parent, [standalone], today);

    expect(result).not.toBe(parent);
    expect(result).toMatchObject({
      scheduleSource: { tmdbId: standalone.tmdbId, seasonNumber: 1 },
      seasonNumber: 5,
      airDate: "2009-06-01",
    });
    expect(result.episodes.map(({ airDate, supplementalAirDate }) => [airDate, supplementalAirDate])).toEqual([
      ["2009-06-01", undefined],
      ["2009-06-08", undefined],
      [null, "2010-01-15"],
      [null, "2010-01-22"],
    ]);
    expect(result.episodes.map(({ tmdbEpisodeId }) => tmdbEpisodeId)).toEqual(
      parent.episodes.map(({ tmdbEpisodeId }) => tmdbEpisodeId),
    );
    expect(cases).toEqual(original);
  });

  it("does not treat matching numbers, generic titles or duplicate blurbs as unique anchors", () => {
    const parent = primary();
    const standalone = alternate();
    for (const season of [parent, standalone.season]) {
      season.episodes = season.episodes.map((episode) => ({
        ...episode,
        name: `第 ${episode.number} 集`,
        overview: stories[0]!.overview,
      }));
    }
    expect(mergeDuplicateSeasonSchedule(parent, [standalone], today)).toBe(parent);
  });

  it("rejects mismatched numbers, incomplete catalogues and explicitly reordered episodes", () => {
    const parent = primary();
    const wrongNumber = alternate();
    wrongNumber.season.episodes[3]!.number = 5;
    const incomplete = alternate();
    incomplete.season.complete = false;
    const reordered = alternate();
    reordered.season.episodes[0] = { ...reordered.season.episodes[0]!, ...stories[1]! };
    for (const candidate of [wrongNumber, incomplete, reordered]) {
      expect(mergeDuplicateSeasonSchedule(parent, [candidate], today)).toBe(parent);
    }
  });

  it("keeps a known future conflict and never borrows a same-day or future air date", () => {
    const parent = primary();
    const standalone = alternate();
    standalone.season.episodes[0]!.airDate = "2027-01-01";
    expect(mergeDuplicateSeasonSchedule(parent, [standalone], today)).toBe(parent);
    standalone.season.episodes[0]!.airDate = parent.episodes[0]!.airDate;
    standalone.season.episodes[2]!.airDate = today;
    standalone.season.episodes[3]!.airDate = "2027-01-02";
    expect(mergeDuplicateSeasonSchedule(parent, [standalone], today)).toBe(parent);
    standalone.season.episodes[3]!.airDate = "2010-01-22";
    expect(
      mergeDuplicateSeasonSchedule(parent, [standalone], today).episodes.map(
        ({ supplementalAirDate }) => supplementalAirDate,
      ),
    ).toEqual([undefined, undefined, undefined, "2010-01-22"]);
  });

  it("rejects differing verified sources and chooses a stable source when they agree", () => {
    const parent = primary();
    const earlierId = alternate(2222);
    const laterId = alternate(3333);
    expect(mergeDuplicateSeasonSchedule(parent, [laterId, earlierId], today).scheduleSource).toEqual({
      tmdbId: earlierId.tmdbId,
      seasonNumber: 1,
    });
    laterId.season.episodes[2]!.airDate = "2010-01-16";
    expect(mergeDuplicateSeasonSchedule(parent, [laterId, earlierId], today)).toBe(parent);
  });
});
