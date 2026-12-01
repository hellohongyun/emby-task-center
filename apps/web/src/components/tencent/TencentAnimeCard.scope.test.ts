import { render, screen } from "@testing-library/vue";
import { expect, it } from "vitest";
import type { TencentAnimeItem } from "@emby-task-center/contracts/tencent-anime";
import TencentAnimeCard from "./TencentAnimeCard.vue";
function work(): TencentAnimeItem {
  return {
    id: "scope001",
    category: "variety",
    title: "多年节目",
    year: 2020,
    posterUrl: null,
    overview: "",
    tmdbId: null,
    releaseState: "released",
    episodes: [],
    episodesComplete: true,
    totalEpisodes: null,
    updateText: null,
    ranks: [],
    firstSeenAt: "2026-11-30T00:00:00Z",
    lastSeenAt: "2026-11-30T00:00:00Z",
    detailFetchedAt: "2026-11-30T00:00:00Z",
    detailError: null,
    match: {
      mode: "auto",
      state: "matched",
      libraryItemId: 1,
      embyItemId: "show1",
      title: "多年节目",
      season: 2026,
      episodeOffset: 0,
      candidates: [],
      reason: null,
    },
    availability: {
      status: "available",
      missingEpisodes: [],
      waitingEpisodes: [],
      localEpisodeNumbers: [],
      reason: null,
    },
  };
}
it("labels an explicit yearly scope without claiming every year of the program is complete", () => {
  const item = { ...work(), totalEpisodes: 1000, directoryScope: { year: 2026, label: "2026年度已上线正片" } };
  render(TencentAnimeCard, { props: { item, busy: false } });
  expect(screen.getByText("统计范围：2026年度已上线正片")).toBeInTheDocument();
  expect(screen.getByText("统计范围内正片已入库")).toBeInTheDocument();
  expect(screen.getByText(/此结论不代表其他年度库存/)).toBeInTheDocument();
  expect(screen.queryByText("已入库", { exact: true })).not.toBeInTheDocument();
  expect(screen.getByText("正片目录：已验证统计范围内目录")).toBeInTheDocument();
  expect(screen.queryByText(/预计总期数/)).not.toBeInTheDocument();
});
it("never invents a current-year limit for a program that has no explicit year navigation", () => {
  render(TencentAnimeCard, { props: { item: work(), busy: false } });
  expect(screen.queryByText(/统计范围：/)).not.toBeInTheDocument();
  expect(screen.getByText("已入库", { exact: true })).toBeInTheDocument();
});
it("lists only the provided film language editions and their actual access requirements", () => {
  const item = work();
  item.category = "movie";
  item.feature = { id: "filmzh", title: "国语正片", access: "paid", availableAt: null };
  item.featureVersions = [
    { ...item.feature, language: "国语" },
    { id: "filmja", title: "日语正片", language: "日语", access: "vip", availableAt: null },
  ];
  render(TencentAnimeCard, { props: { item, busy: false } });
  expect(screen.getByText("正片语言版本（2）")).toBeInTheDocument();
  expect(screen.getByText("国语 · 国语正片（额外付费）")).toBeInTheDocument();
  expect(screen.getByText("日语 · 日语正片（会员正片）")).toBeInTheDocument();
  expect(screen.queryByText("英语")).not.toBeInTheDocument();
});
