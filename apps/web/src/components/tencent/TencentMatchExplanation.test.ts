import { fireEvent, render, screen } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import type { TencentAnimeMatch, TencentMatchCandidate } from "@emby-task-center/contracts/tencent-anime";
import TencentMatchExplanation from "./TencentMatchExplanation.vue";

const candidate: TencentMatchCandidate = {
  libraryItemId: 8,
  title: "测试第二季",
  year: 2026,
  embyItemId: "s8",
  tmdbId: 80,
  rootName: "动漫库",
  seasons: [1, 2],
  recommendedSeason: 2,
  recommendedOffset: -100,
  evidence: ["分季元数据确认第 2 季", "腾讯 101 集对应本地 1 集"],
};
function match(): TencentAnimeMatch {
  return {
    mode: "auto",
    state: "ambiguous",
    libraryItemId: null,
    embyItemId: null,
    title: null,
    season: null,
    episodeOffset: 0,
    candidates: [candidate],
    reason: "多个候选需要确认",
    evidence: ["片名归一化一致", "年份兼容", "分季信息需核实"],
    confidence: "medium",
    method: "season_identity",
  };
}
describe("Tencent smart match explanations", () => {
  it("explains evidence, confidence and candidate season/offset without writing data", async () => {
    const view = render(TencentMatchExplanation, { props: { match: match(), interactive: true } });
    expect(screen.getByText(/匹配把握：中/)).toBeInTheDocument();
    expect(screen.getByText(/建议第 2 季/)).toHaveTextContent("本地集数偏移 -100");
    expect(screen.getByText("腾讯 101 集对应本地 1 集")).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "应用单季建议到草稿" }));
    expect(view.emitted().choose).toEqual([[candidate]]);
  });
  it("does not invent an offset or season recommendation", () => {
    const noSuggestion = { ...candidate, recommendedSeason: undefined, recommendedOffset: undefined };
    render(TencentMatchExplanation, {
      props: { match: { ...match(), candidates: [noSuggestion] }, interactive: true },
    });
    expect(screen.getByText(/库存分季：1、2，尚未确认对应季/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "应用单季建议到草稿" })).not.toBeInTheDocument();
    expect(screen.queryByText(/建议第/)).not.toBeInTheDocument();
  });
  it("keeps compact candidate lists collapsed and read-only", () => {
    render(TencentMatchExplanation, { props: { match: match(), compact: true } });
    expect(screen.getByText("更多匹配依据")).toBeInTheDocument();
    expect(screen.queryByText("待确认候选（1）")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
