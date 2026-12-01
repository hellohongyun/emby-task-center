import { expect, it } from "vitest";
import { segmentError, type TencentSegmentDraft } from "./segment-draft";

const first: TencentSegmentDraft = { libraryItemId: 1, season: 1, sourceStart: 1, sourceEnd: 100, episodeOffset: 0 };
it("accepts continuous Tencent episodes across different local seasons", () => {
  expect(segmentError([first, { ...first, season: 2, sourceStart: 101, sourceEnd: null, episodeOffset: -100 }])).toBe(
    "",
  );
});
it("rejects reuse of one local episode range for multiple Tencent ranges", () => {
  expect(segmentError([first, { ...first, sourceStart: 101, sourceEnd: null, episodeOffset: -100 }])).toContain(
    "本地集号不能重复",
  );
});
it("rejects nonpositive local episode numbers and a nonfinal unbounded range", () => {
  expect(segmentError([{ ...first, episodeOffset: -1 }])).toContain("本地起始集必须大于零");
  expect(
    segmentError([
      { ...first, sourceEnd: null },
      { ...first, sourceStart: 101, sourceEnd: 200 },
    ]),
  ).toContain("仅最后一段");
});
