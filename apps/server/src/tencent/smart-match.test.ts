import { describe, expect, it } from "vitest";
import {
  createTencentSmartCandidateIndex,
  discoverTencentSmartCandidates,
  inferTencentSmartMatch,
  parseSmartTitle,
  type SmartMatchCandidate,
  type SmartMatchWork,
} from "./smart-match";

const subtitles = ["神秘的魂殿", "黑印拍卖会", "鹬蚌相争"];
const work = (value: Partial<SmartMatchWork> = {}): SmartMatchWork => ({
  title: "斗破苍穹年番",
  year: 2022,
  tmdbId: null,
  premiereDate: "2022-07-31",
  contentKind: "animation",
  episodes: subtitles.map((subtitle, index) => ({ number: index + 1, title: `第${index + 1}集`, subtitle })),
  ...value,
});
const candidate = (value: Partial<SmartMatchCandidate> = {}): SmartMatchCandidate => ({
  libraryItemId: 1,
  rootId: 1,
  embyItemId: "series1",
  title: "斗破苍穹",
  aliases: [],
  year: 2017,
  tmdbId: null,
  seasons: [1, 2, 3, 4, 5],
  contentKind: "animation",
  seasonDetails: [
    { season: 1, premiereYear: 2017, premiereDate: "2017-01-07" },
    { season: 5, premiereYear: 2022, premiereDate: "2022-07-31" },
  ],
  ...value,
});

describe("smart work identity and season inference", () => {
  it("treats version labels as structure without deleting ordinary title characters", () => {
    expect(parseSmartTitle("星河半年番").base).toBe("星河");
    expect(parseSmartTitle("真人修仙传").base).toBe("真人修仙传");
    expect(parseSmartTitle("真人修仙传").kind).toBe("unknown");
    expect(parseSmartTitle("星河（真人版）").kind).toBe("live_action");
  });
  it("excludes a same-named unknown-kind live series only when every season has a confirmed incompatible premiere", () => {
    const other = candidate({
      libraryItemId: 2,
      year: 2018,
      seasons: [1],
      contentKind: "unknown",
      seasonDetails: [{ season: 1, premiereDate: "2018-09-03", premiereYear: 2018 }],
    });
    const result = inferTencentSmartMatch(work(), [candidate(), other]);
    expect(result).toMatchObject({ state: "matched", season: 5, libraryItemId: 1 });
    expect(result.evidence.join(" ")).toContain("其他候选");
    expect(inferTencentSmartMatch(work(), [candidate(), { ...other, seasonDetails: undefined }]).state).toBe(
      "ambiguous",
    );
  });
  it("does not exclude a long continuous season whose later episodes reach the source premiere", () => {
    const other = candidate({
      libraryItemId: 2,
      year: 2018,
      seasons: [1],
      contentKind: "unknown",
      seasonDetails: [{ season: 1, premiereDate: "2018-09-03", episodes: [{ number: 100, airDate: "2022-07-31" }] }],
    });
    expect(inferTencentSmartMatch(work(), [candidate(), other]).state).toBe("ambiguous");
  });
  it("maps the 2022 annual cover to a 2017 series only through the real matching season premiere", () => {
    const result = inferTencentSmartMatch(work(), [candidate()]);
    expect(result).toMatchObject({ state: "matched", season: 5, episodeOffset: 0, method: "season_premiere_date" });
    expect(result.evidence.join(" ")).toContain("2022-07-31");
  });
  it("does not hardcode the title or season number", () => {
    expect(
      inferTencentSmartMatch(work({ title: "另一个动画年番", premiereDate: "2024-09-01", year: 2024 }), [
        candidate({
          title: "另一个动画",
          year: 2010,
          seasons: [1, 7],
          seasonDetails: [
            { season: 1, premiereYear: 2010 },
            { season: 7, premiereYear: 2024, premiereDate: "2024-09-01" },
          ],
        }),
      ]),
    ).toMatchObject({ state: "matched", season: 7 });
  });
  it("keeps a related work ambiguous when only the entire series year and season counts are known", () => {
    expect(inferTencentSmartMatch(work(), [candidate({ seasonDetails: undefined })]).state).toBe("ambiguous");
  });
  it("does not select the season with the most episodes", () => {
    const result = inferTencentSmartMatch(work({ premiereDate: null }), [
      candidate({
        seasonDetails: [
          { season: 4, premiereYear: 2022, episodeCount: 999 },
          { season: 5, premiereYear: 2022, episodeCount: 3 },
        ],
      }),
    ]);
    expect(result.state).toBe("ambiguous");
  });
  it("does not fall back to the year when a known premiere date differs", () => {
    expect(inferTencentSmartMatch(work({ premiereDate: "2022-07-17" }), [candidate()]).state).toBe("ambiguous");
    expect(
      inferTencentSmartMatch(work({ premiereDate: "2022-07-17", year: 2022 }), [
        candidate({ year: 2022, seasons: [5] }),
      ]).state,
    ).toBe("ambiguous");
  });
  it("parses Chinese and English explicit season numbers without mapping the number to a hardcoded IP", () => {
    expect(parseSmartTitle("星河 第十一季").season).toBe(11);
    expect(parseSmartTitle("星河 Season 3").season).toBe(3);
    expect(
      inferTencentSmartMatch(work({ title: "星河第三季", premiereDate: null }), [
        candidate({ title: "星河", seasons: [1, 2, 3], seasonDetails: undefined }),
      ]),
    ).toMatchObject({ state: "matched", season: 3 });
  });
  it("supports standalone season works archived under physical Season 1", () => {
    expect(
      inferTencentSmartMatch(work({ title: "星河第三季", premiereDate: null }), [
        candidate({ title: "星河第三季", year: 2022, seasons: [1], seasonDetails: undefined }),
      ]),
    ).toMatchObject({ state: "matched", season: 1 });
  });
  it("does not equate a motion comic with an unmarked animation by removing the version label", () => {
    expect(
      inferTencentSmartMatch(work({ title: "斗破苍穹动态漫画", premiereDate: "2022-07-31" }), [candidate()]).state,
    ).toBe("ambiguous");
    expect(
      inferTencentSmartMatch(work({ title: "斗破苍穹动态漫画" }), [candidate({ contentKind: "unknown" })]).state,
    ).toBe("ambiguous");
  });
  it("excludes known live action when animation identity is confirmed", () => {
    const live = candidate({ libraryItemId: 2, contentKind: "live_action", year: 2022 });
    expect(inferTencentSmartMatch(work(), [live, candidate()])).toMatchObject({
      state: "matched",
      libraryItemId: 1,
      season: 5,
    });
  });
  it("does not replace a confirmed TMDB identity with another same-title identity", () => {
    expect(inferTencentSmartMatch(work({ tmdbId: 10 }), [candidate({ tmdbId: 20 })]).state).toBe("ambiguous");
  });
  it("uses a verified TMDB entity even if the display titles differ", () => {
    expect(
      inferTencentSmartMatch(work({ tmdbId: 10 }), [candidate({ title: "Battle Through Heaven", tmdbId: 10 })]),
    ).toMatchObject({ state: "matched", season: 5 });
  });
  it("does not silently choose a physical library among duplicate identities", () => {
    const result = inferTencentSmartMatch(work(), [candidate(), candidate({ rootId: 2, libraryItemId: 2 })]);
    expect(result.state).toBe("ambiguous");
    expect(result.candidates).toHaveLength(2);
  });
  it("discovers an unspaced chapter via actual related-title navigation but requires more than its year", () => {
    const source = work({ title: "斗破苍穹三年之约", year: 2021, premiereDate: null, relatedTitles: ["斗破苍穹年番"] });
    const target = candidate({ seasonDetails: [{ season: 4, premiereYear: 2021 }] });
    expect(discoverTencentSmartCandidates(source, [target])).toEqual([target]);
    expect(inferTencentSmartMatch(source, [target]).state).toBe("ambiguous");
    expect(
      inferTencentSmartMatch({ ...source, premiereDate: "2021-10-31" }, [
        { ...target, seasonDetails: [{ season: 4, premiereYear: 2021, premiereDate: "2021-10-31" }] },
      ]),
    ).toMatchObject({ state: "matched", season: 4 });
  });
  it("does not conflate an origin chapter with another same-year annual season", () => {
    expect(parseSmartTitle("斗破苍穹缘起").base).toBe("斗破苍穹");
    expect(
      inferTencentSmartMatch(work({ title: "斗破苍穹缘起", premiereDate: "2022-07-17" }), [candidate()]).state,
    ).toBe("ambiguous");
    expect(inferTencentSmartMatch(work({ title: "斗破苍穹缘起", premiereDate: null }), [candidate()]).state).toBe(
      "ambiguous",
    );
  });
  it("does not discover unrelated works through arbitrary title prefixes", () => {
    expect(inferTencentSmartMatch(work({ title: "斗破苍穹外传说", relatedTitles: [] }), [candidate()]).state).toBe(
      "unmatched",
    );
  });
  it("preserves subtype metadata through a reusable exact-base index", () => {
    const targets = [{ ...candidate(), valid: true, rootName: "动漫库", episodes: [] }];
    const index = createTencentSmartCandidateIndex(targets);
    expect(discoverTencentSmartCandidates(work(), index)[0].rootName).toBe("动漫库");
  });
});
