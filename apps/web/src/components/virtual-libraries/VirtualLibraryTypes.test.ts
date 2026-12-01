import { fireEvent, render, screen } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import VirtualLibraryForm from "./VirtualLibraryForm.vue";
import VirtualLibraryItems from "./VirtualLibraryItems.vue";
import VirtualSourcePicker from "./VirtualSourcePicker.vue";
import {
  isSystemMarketSource,
  marketSourceLabel,
  tencentCategoryLabel,
  tencentLastSuccessLabel,
  tencentMissingEpisodeSummary,
  tencentPlaybackLabel,
  tencentPlaybackTone,
  tencentRankSummary,
  tencentSyncLabel,
  tencentSyncTone,
} from "./virtual-library-types";

const movie = { itemId: "42", name: "周末电影", type: "Movie", year: 2026, imageTag: null };
const series = { ...movie, itemId: "43", name: "周末剧集", type: "Series" };

it("keeps incompatible source content visible with a disabled checkbox and explanation", async () => {
  const view = render(VirtualSourcePicker, {
    props: {
      collectionType: "tvshows",
      items: [movie, series],
      roots: [],
      selected: [],
      added: new Set<string>(),
      search: "",
      parent: "",
      loading: false,
      busy: false,
      total: 2,
      start: 0,
      limit: 24,
    },
  });
  expect(screen.getByRole("checkbox", { name: "选择 周末电影" })).toBeDisabled();
  expect(screen.getByText(/《周末电影》.*不兼容/)).toHaveTextContent("混合库");
  expect(screen.getByRole("checkbox", { name: "选择 周末剧集" })).toBeEnabled();
  await view.rerender({ collectionType: "movies" });
  expect(screen.getByRole("checkbox", { name: "选择 周末电影" })).toBeEnabled();
  expect(screen.getByRole("checkbox", { name: "选择 周末剧集" })).toBeDisabled();
  await view.rerender({ collectionType: "mixed" });
  expect(screen.getByRole("checkbox", { name: "选择 周末电影" })).toBeEnabled();
  expect(screen.getByRole("checkbox", { name: "选择 周末剧集" })).toBeEnabled();
});

it("offers only movies and whole series even if a source response includes seasons, episodes or people", () => {
  render(VirtualSourcePicker, {
    props: {
      collectionType: "tvshows",
      items: [
        movie,
        series,
        { ...movie, itemId: "season", name: "第一季", type: "Season" },
        { ...movie, itemId: "episode", name: "第一集", type: "Episode" },
        { ...movie, itemId: "person", name: "演员", type: "Person" },
      ],
      roots: [],
      selected: [],
      added: new Set<string>(),
      search: "",
      parent: "",
      loading: false,
      busy: false,
      total: 5,
      start: 0,
      limit: 24,
    },
  });
  expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  expect(screen.queryByText("第一季")).not.toBeInTheDocument();
  expect(screen.queryByText("第一集")).not.toBeInTheDocument();
  expect(screen.queryByText("演员")).not.toBeInTheDocument();
  expect(screen.getByText(/不单独选择季和分集/)).toBeInTheDocument();
  expect(screen.getByText(/^剧集库只允许加入整部剧/)).toBeInTheDocument();
});

it("keeps existing season and episode mappings visible", () => {
  render(VirtualLibraryItems, {
    props: {
      collectionType: "tvshows",
      items: [
        { ...movie, itemId: "season", name: "第一季", type: "Season" },
        { ...movie, itemId: "episode", name: "第一集", type: "Episode" },
      ],
      loading: false,
      busy: false,
    },
  });
  expect(screen.getByText("第一季")).toBeInTheDocument();
  expect(screen.getByText("第一集")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("warns about existing mismatched mappings without removing them", () => {
  render(VirtualLibraryItems, { props: { collectionType: "tvshows", items: [movie], loading: false, busy: false } });
  expect(screen.getByRole("alert")).toHaveTextContent("有 1 项内容与当前剧集库类型不兼容");
  expect(screen.getByRole("alert")).toHaveTextContent("《周末电影》");
  expect(screen.getByRole("alert")).toHaveTextContent("混合");
  expect(screen.getByRole("button", { name: "从虚拟库移除 周末电影" })).toBeEnabled();
});

it("blocks incompatible type changes before save and allows mixed", async () => {
  const view = render(VirtualLibraryForm, {
    props: {
      initial: { name: "精选", collectionType: "mixed", sortOrder: 0 },
      editing: true,
      busy: false,
      items: [movie],
      itemsLoading: false,
    },
  });
  expect(screen.getByText(/显示类型会影响客户端筛选/)).toBeInTheDocument();
  await fireEvent.update(screen.getByRole("combobox", { name: "显示类型" }), "tvshows");
  expect(screen.getByRole("button", { name: "保存媒体库" })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("无法切换到此类型");
  await fireEvent.submit(view.container.querySelector("form")!);
  expect(view.emitted().save).toBeUndefined();
  await fireEvent.update(screen.getByRole("combobox", { name: "显示类型" }), "mixed");
  await fireEvent.click(screen.getByRole("button", { name: "保存媒体库" }));
  expect(view.emitted().save).toEqual([[{ name: "精选", collectionType: "mixed", sortOrder: 0 }]]);
});

it("allows renaming a legacy mismatched library without changing its type", async () => {
  const view = render(VirtualLibraryForm, {
    props: {
      initial: { name: "旧库", collectionType: "tvshows", sortOrder: 0 },
      editing: true,
      busy: false,
      items: [movie],
      itemsLoading: false,
    },
  });
  await fireEvent.update(screen.getByRole("textbox", { name: "媒体库名称" }), "新库名");
  await fireEvent.click(screen.getByRole("button", { name: "保存媒体库" }));
  expect(view.emitted().save).toEqual([[{ name: "新库名", collectionType: "tvshows", sortOrder: 0 }]]);
});

it("waits for existing mappings before checking a changed library type", async () => {
  render(VirtualLibraryForm, {
    props: {
      initial: { name: "精选", collectionType: "mixed", sortOrder: 0 },
      editing: true,
      busy: false,
      items: [],
      itemsLoading: true,
    },
  });
  await fireEvent.update(screen.getByRole("combobox", { name: "显示类型" }), "movies");
  expect(screen.getByRole("status")).toHaveTextContent("正在检查已加入内容");
  expect(screen.getByRole("button", { name: "保存媒体库" })).toBeDisabled();
});

describe("virtual market source and Tencent label helpers", () => {
  it("labels system market sources without inventing one for local libraries", () => {
    expect(marketSourceLabel("tencent")).toBe("腾讯视频系统");
    expect(marketSourceLabel("tgtodrive")).toBe("系统自带");
    expect(marketSourceLabel("local")).toBeNull();
    expect(marketSourceLabel(undefined)).toBeNull();
    expect(isSystemMarketSource("tencent")).toBe(true);
    expect(isSystemMarketSource("tgtodrive")).toBe(true);
    expect(isSystemMarketSource("local")).toBe(false);
    expect(isSystemMarketSource(null)).toBe(false);
  });

  it("maps Tencent sync states to wording and existing status tones", () => {
    expect(tencentSyncLabel("ok")).toBe("正常");
    expect(tencentSyncLabel("partial")).toBe("部分更新失败");
    expect(tencentSyncLabel("stale")).toBe("待更新");
    expect(tencentSyncLabel("pending")).toBe("待同步");
    expect(tencentSyncLabel(null)).toBe("待同步");
    expect(tencentSyncTone("ok")).toBe("good");
    expect(tencentSyncTone("partial")).toBe("warn");
    expect(tencentSyncTone("stale")).toBe("warn");
    expect(tencentSyncTone("pending")).toBe("muted");
  });

  it("maps viewer playback conclusions to labels and tones", () => {
    expect(tencentPlaybackLabel("playable")).toBe("可播放");
    expect(tencentPlaybackLabel("partial")).toBe("部分可播放");
    expect(tencentPlaybackLabel("pending")).toBe("待核验");
    expect(tencentPlaybackLabel("upcoming")).toBe("待上线");
    expect(tencentPlaybackLabel("unavailable")).toBe("暂无可播放内容");
    expect(tencentPlaybackTone("playable")).toBe("good");
    expect(tencentPlaybackTone("partial")).toBe("warn");
    expect(tencentPlaybackTone("pending")).toBe("warn");
    expect(tencentPlaybackTone("upcoming")).toBe("muted");
    expect(tencentPlaybackTone("unavailable")).toBe("muted");
  });

  it("localizes Tencent categories and keeps unknown categories readable", () => {
    expect(tencentCategoryLabel("anime")).toBe("动漫");
    expect(tencentCategoryLabel("tv")).toBe("电视剧");
    expect(tencentCategoryLabel("movie")).toBe("电影");
    expect(tencentCategoryLabel("variety")).toBe("综艺");
    expect(tencentCategoryLabel("documentary")).toBe("纪录片");
    expect(tencentCategoryLabel("unknown")).toBe("unknown");
  });

  it("formats last success times with an explicit not-yet-synced fallback", () => {
    expect(tencentLastSuccessLabel(null)).toBe("尚未成功同步");
    expect(tencentLastSuccessLabel("not-a-date")).toBe("时间未知");
    expect(tencentLastSuccessLabel("2026-11-30T10:00:00.000Z")).toContain("2026");
  });

  it("summarizes single- and multi-board ranks and missing episode labels", () => {
    expect(tencentRankSummary("anime", 3, [{ category: "anime", rank: 3 }])).toBe("动漫榜 #3");
    expect(tencentRankSummary("anime", 3, null)).toBe("动漫榜 #3");
    expect(
      tencentRankSummary("tv", 2, [
        { category: "tv", rank: 2 },
        { category: "anime", rank: 5 },
      ]),
    ).toBe("电视剧 #2、动漫 #5");
    expect(tencentMissingEpisodeSummary([])).toBe("");
    expect(tencentMissingEpisodeSummary(["第 1 集", "第 2 集"])).toBe("第 1 集、第 2 集");
    expect(tencentMissingEpisodeSummary(["第 1 集", "第 2 集", "第 3 集", "第 4 集"])).toBe(
      "第 1 集、第 2 集、第 3 集 +1",
    );
  });
});
