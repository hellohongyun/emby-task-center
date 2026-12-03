import { describe, expect, it } from "vitest";
import { groupFollowFamilies, readFollowSeriesPart, type FollowFamilyEvidence } from "./series-family";

const root: FollowFamilyEvidence = {
  id: 101,
  title: "星海纪事",
  originalTitle: "Star Chronicles",
  aliases: ["星海紀事"],
  regularSeasons: [1],
  firstAirDate: "2022-05-01",
};
const sequel: FollowFamilyEvidence = {
  id: 202,
  title: "星海纪事：远航",
  originalTitle: "Star Chronicles: The Voyage",
  localTitles: ["星海紀事 第二季"],
  regularSeasons: [1],
  firstAirDate: "2022-10-01",
};

describe("readFollowSeriesPart", () => {
  it.each([
    ["星海纪事：第十二季（新篇）", "星海纪事", 12],
    ["星海纪事第２期", "星海纪事", 2],
    ["星海纪事 第两部", "星海纪事", 2],
    ["Star.Chronicles.S02", "Star.Chronicles", 2],
    ["Star Chronicles Season 3: The Return", "Star Chronicles", 3],
    ["Star Chronicles - Part IV", "Star Chronicles", 4],
    ["Star Chronicles (Season 6)", "Star Chronicles", 6],
  ])("identifies the explicit part of %s", (title, base, order) => {
    expect(readFollowSeriesPart(title)).toEqual({ base, order });
  });

  it.each([
    "Star Chronicles 2",
    "Star Chronicles S02E03",
    "Star Chronicles Season IV Part II",
    "Star Chronicles Part IIX",
    "星海纪事外传 第二季",
    "系列的第二季是",
    "Season 2",
  ])("rejects an ambiguous, generic or unrelated title %s", (title) => {
    expect(readFollowSeriesPart(title)).toBeNull();
  });
});

describe("groupFollowFamilies", () => {
  const family = { key: "tmdb-tv:101", title: "星海纪事" };

  it("presents a verified alternative-title sequel alongside its root with both original work IDs", () => {
    const later = {
      ...sequel,
      id: 303,
      title: "The Return",
      originalTitle: "",
      aliases: ["Star Chronicles Part III"],
      localTitles: [],
      firstAirDate: "2023-08-25",
    };
    const entries = [later, sequel, root];
    expect([...groupFollowFamilies(entries)]).toEqual([
      [101, { ...family, order: 1 }],
      [202, { ...family, order: 2 }],
      [303, { ...family, order: 3 }],
    ]);
    expect(sequel.regularSeasons).toEqual([1]);
  });

  it("uses a unique TMDB alias as a root name, even without a local title", () => {
    const family = groupFollowFamilies([
      { ...root, aliases: ["星海"] },
      { ...sequel, originalTitle: "", title: "星海 第2季", localTitles: [] },
    ]);
    expect(family.get(202)?.key).toBe("tmdb-tv:101");
  });

  it("requires support from official titles when an Emby title claims an ordinal", () => {
    const alternateWork = { ...sequel, title: "另一部作品", originalTitle: "Another Work" };
    expect(groupFollowFamilies([root, alternateWork]).size).toBe(0);
  });

  it("leaves remakes, spinoffs and competing roots independent", () => {
    const remakeRoot = { ...root, id: 909, firstAirDate: "2021-05-01" };
    const spinoff = { ...sequel, title: "星海纪事外传：远航" };
    const remakeSequel = { ...sequel, title: "星海纪事：远航 重制版" };
    expect(groupFollowFamilies([root, remakeRoot, sequel]).size).toBe(0);
    expect(groupFollowFamilies([root, spinoff]).size).toBe(0);
    expect(groupFollowFamilies([root, remakeSequel]).size).toBe(0);
  });

  it("leaves mixed ordinal claims, duplicate members and overlapping root catalogues independent", () => {
    const conflicting = { ...sequel, aliases: ["Star Chronicles Part III"] };
    const duplicate = { ...sequel, id: 203 };
    expect(groupFollowFamilies([root, conflicting]).size).toBe(0);
    expect(groupFollowFamilies([root, sequel, duplicate]).size).toBe(0);
    expect(groupFollowFamilies([{ ...root, regularSeasons: [1, 2] }, sequel]).size).toBe(0);
  });

  it("requires useful chronological evidence in the same year and rejects reversals between members", () => {
    const early = { ...sequel, firstAirDate: "2022-01-01" };
    const undated = { ...sequel, year: 2022, firstAirDate: null };
    const laterOrdinal = {
      ...sequel,
      id: 303,
      title: "星海纪事 第三季",
      originalTitle: "",
      localTitles: [],
      firstAirDate: "2022-07-01",
    };
    expect(groupFollowFamilies([root, early]).size).toBe(0);
    expect(groupFollowFamilies([root, undated]).size).toBe(0);
    expect(groupFollowFamilies([root, sequel, laterOrdinal]).size).toBe(0);
    expect(groupFollowFamilies([sequel]).size).toBe(0);
  });
});
