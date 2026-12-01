import { expect, it } from "vitest";
import { inferTencentSmartMatch } from "./smart-match";
import { smartWorkOf } from "./identity-cache";
import type { StoredWork } from "./store";
import type { SmartMatchCandidate, SmartMatchWork } from "./smart-match-types";

it("separates a later platform broadcast from an explicit release year without changing stored source data", () => {
  const raw = {
    details: { title: "测试动画", year: 2020, premiereDate: "2023-12-22", episodes: [] },
  } as unknown as StoredWork;
  expect(smartWorkOf(raw).premiereDate).toBeNull();
  expect(raw.details.premiereDate).toBe("2023-12-22");
  raw.details.premiereDate = "2020-10-03";
  expect(smartWorkOf(raw).premiereDate).toBe("2020-10-03");
});
it("does not let a differently dated remake block the verified explicit season of the original", () => {
  const work: SmartMatchWork = {
    title: "竞技少年 第1季",
    year: 2017,
    tmdbId: null,
    premiereDate: null,
    contentKind: "animation",
    episodes: [1, 2, 3].map((number) => ({ number, title: `第${number}集` })),
  };
  const original: SmartMatchCandidate = {
    title: "竞技少年",
    year: 2017,
    tmdbId: 1,
    aliases: [],
    rootId: 1,
    libraryItemId: 1,
    embyItemId: "original",
    contentKind: "animation",
    seasons: [1],
    seasonDetails: [{ season: 1, premiereYear: 2017, premiereDate: "2017-04-07" }],
  };
  const remake: SmartMatchCandidate = {
    ...original,
    year: 2019,
    tmdbId: 2,
    libraryItemId: 2,
    embyItemId: "remake",
    contentKind: "unknown",
    seasonDetails: [{ season: 1, premiereYear: 2019 }],
  };
  expect(inferTencentSmartMatch(work, [original, remake])).toMatchObject({
    state: "matched",
    libraryItemId: 1,
    season: 1,
  });
});
it("preserves independent continuous story proof rather than rejecting it by a conflicting catalog year alone", () => {
  const work: SmartMatchWork = {
    title: "竞技少年 第1季",
    year: 2017,
    tmdbId: null,
    premiereDate: null,
    episodes: [1, 2, 3].map((number) => ({ number, title: `独立故事标题${number}章`, durationSeconds: 1200 })),
  };
  const candidate: SmartMatchCandidate = {
    title: "竞技少年",
    year: 2019,
    tmdbId: 2,
    aliases: [],
    rootId: 1,
    libraryItemId: 1,
    embyItemId: "series",
    seasons: [1],
    seasonDetails: [{ season: 1, premiereYear: 2019, episodes: work.episodes.map((episode) => ({ ...episode })) }],
  };
  expect(inferTencentSmartMatch(work, [candidate])).toMatchObject({ state: "matched", method: "episode_titles" });
});
