import { fireEvent, render, screen } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import type { TencentAnimeItem, TencentMatchCandidate } from "@emby-task-center/contracts/tencent-anime";
import TencentAnimeMatch from "./TencentAnimeMatch.vue";

const item = {
  id: "test123",
  title: "测试动漫",
  match: { libraryItemId: null, season: null, episodeOffset: 0 },
} as TencentAnimeItem;
const candidate: TencentMatchCandidate = {
  libraryItemId: 8,
  embyItemId: "emby8",
  title: "测试动漫",
  year: 2026,
  tmdbId: 88,
  rootName: "动漫",
  seasons: [1, 2],
};

describe("Tencent manual mapping", () => {
  it("searches the selected Emby title and restores its inferred season when the Tencent title differs", async () => {
    const selected = { ...candidate, title: "云海", year: 2017, seasons: [1, 2, 3, 4, 5] };
    const search = vi.fn().mockResolvedValue([selected]);
    render(TencentAnimeMatch, {
      props: {
        item: { ...item, title: "云海年番", match: { ...item.match, title: "云海", libraryItemId: 8, season: 5 } },
        busy: false,
        search,
        save: vi.fn(),
      },
    });
    await screen.findByRole("option", { name: /云海.*2017/ });
    expect(search).toHaveBeenCalledWith("云海", "tv");
    expect(screen.getByLabelText("对应分季")).toHaveValue("5");
  });
  it("applies a recommended season and offset to draft without saving until confirmed", async () => {
    const recommendation = {
      ...candidate,
      recommendedSeason: 2,
      recommendedOffset: -100,
      evidence: ["明确的季集编号"],
    };
    const suggested = { ...item, match: { ...item.match, candidates: [recommendation], state: "ambiguous" as const } };
    const save = vi.fn().mockResolvedValue(true);
    render(TencentAnimeMatch, {
      props: { item: suggested, busy: false, search: vi.fn().mockResolvedValue([candidate]), save },
    });
    await fireEvent.click(screen.getByRole("button", { name: "应用单季建议到草稿" }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Emby 作品")).toHaveValue("8");
    expect(screen.getByLabelText("对应分季")).toHaveValue("2");
    expect(screen.getByLabelText("本地集数偏移")).toHaveValue(-100);
    await fireEvent.submit(screen.getByRole("button", { name: "保存手动关联" }).closest("form")!);
    expect(save).toHaveBeenCalledWith("test123", { mode: "manual", libraryItemId: 8, season: 2, episodeOffset: -100 });
  });
  it("edits and preserves all saved multi-season segments without poll overwrites", async () => {
    const segments = [
      { libraryItemId: 8, season: 1, sourceStart: 1, sourceEnd: 100, episodeOffset: 0, title: "第一季" },
      { libraryItemId: 8, season: 2, sourceStart: 101, sourceEnd: null, episodeOffset: -100, title: "第二季" },
    ];
    const saved = { ...item, match: { ...item.match, segments } };
    const save = vi.fn().mockResolvedValue(true);
    const view = render(TencentAnimeMatch, {
      props: { item: saved, busy: false, search: vi.fn().mockResolvedValue([candidate]), save },
    });
    expect(screen.getAllByLabelText("腾讯起始集")).toHaveLength(2);
    await fireEvent.update(screen.getAllByLabelText("本段集数偏移")[1]!, "-99");
    await view.rerender({ item: { ...saved, match: { ...saved.match } } });
    await fireEvent.submit(screen.getByRole("button", { name: "保存多段关联" }).closest("form")!);
    expect(save).toHaveBeenCalledWith("test123", {
      mode: "manual",
      episodeOffset: 0,
      segments: segments.map(({ title: _title, ...segment }, index) => ({
        ...segment,
        episodeOffset: index ? -99 : 0,
      })),
    });
  });

  it("refuses overlapping source ranges and adding after an unbounded segment", async () => {
    const save = vi.fn();
    const segments = [
      { libraryItemId: 8, season: 1, sourceStart: 1, sourceEnd: 100, episodeOffset: 0 },
      { libraryItemId: 8, season: 2, sourceStart: 99, sourceEnd: null, episodeOffset: -98 },
    ];
    render(TencentAnimeMatch, {
      props: {
        item: { ...item, match: { ...item.match, segments } },
        busy: false,
        search: vi.fn().mockResolvedValue([candidate]),
        save,
      },
    });
    await fireEvent.submit(screen.getByRole("button", { name: "保存多段关联" }).closest("form")!);
    expect(screen.getByRole("alert")).toHaveTextContent("区间不能重叠");
    expect(save).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole("button", { name: "添加映射区间" }));
    expect(screen.getByRole("alert")).toHaveTextContent("填写上一段的腾讯结束集");
    expect(screen.getAllByLabelText("腾讯起始集")).toHaveLength(2);
  });
  it("saves the selected season and numbering offset and only closes on success", async () => {
    const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const view = render(TencentAnimeMatch, {
      props: { item, busy: false, search: vi.fn().mockResolvedValue([candidate]), save },
    });
    await screen.findByRole("option", { name: /测试动漫.*2026/ });
    await fireEvent.update(screen.getByLabelText("Emby 作品"), "8");
    await fireEvent.update(screen.getByLabelText("对应分季"), "2");
    await fireEvent.update(screen.getByLabelText("本地集数偏移"), "-100");
    const form = screen.getByRole("button", { name: "保存手动关联" }).closest("form")!;
    await fireEvent.submit(form);
    expect(save).toHaveBeenLastCalledWith("test123", {
      mode: "manual",
      libraryItemId: 8,
      season: 2,
      episodeOffset: -100,
    });
    expect(view.emitted().close).toBeUndefined();
    await fireEvent.submit(form);
    await vi.waitFor(() => expect(view.emitted().close).toHaveLength(1));
  });

  it("resets mapping without persisting the previous numbering offset", async () => {
    const save = vi.fn().mockResolvedValue(true);
    render(TencentAnimeMatch, { props: { item, busy: false, search: vi.fn().mockResolvedValue([]), save } });
    await fireEvent.update(screen.getByLabelText("本地集数偏移"), "10");
    await fireEvent.click(screen.getByRole("button", { name: "恢复自动匹配" }));
    expect(save).toHaveBeenCalledWith("test123", { mode: "auto", episodeOffset: 0 });
  });

  it("retains the newest search when an earlier slow response completes", async () => {
    let resolveOld!: (items: TencentMatchCandidate[]) => void;
    const search = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValue([{ ...candidate, title: "新搜索结果" }]);
    render(TencentAnimeMatch, { props: { item, busy: false, search, save: vi.fn() } });
    await fireEvent.update(screen.getByLabelText("搜索 Emby"), "新搜索");
    await fireEvent.submit(screen.getByRole("button", { name: "搜索中…" }).closest("form")!);
    await screen.findByRole("option", { name: /新搜索结果/ });
    resolveOld([{ ...candidate, title: "旧结果" }]);
    await Promise.resolve();
    expect(screen.queryByRole("option", { name: /旧结果/ })).not.toBeInTheDocument();
  });
});
