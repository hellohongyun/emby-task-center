import { fireEvent, render, screen } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import type { TencentAnimeItem } from "@emby-task-center/contracts/tencent-anime";
import TencentAnimeCard from "./TencentAnimeCard.vue";
import TencentAnimeSettings from "./TencentAnimeSettings.vue";

function item(): TencentAnimeItem {
  return {
    id: "test123",
    title: "动漫测试",
    year: 2026,
    posterUrl: null,
    overview: "测试简介",
    tmdbId: null,
    releaseState: "released",
    episodes: [],
    episodesComplete: false,
    totalEpisodes: 100,
    updateText: null,
    ranks: [{ board: "hot", rank: 2, previousRank: 8, current: true, seenAt: "2026-11-29T00:00:00Z" }],
    firstSeenAt: "2026-11-29T00:00:00Z",
    lastSeenAt: "2026-11-29T00:00:00Z",
    detailFetchedAt: null,
    detailError: "目录获取失败",
    match: {
      mode: "auto",
      state: "unmatched",
      libraryItemId: null,
      embyItemId: null,
      title: null,
      season: null,
      episodeOffset: 0,
      candidates: [],
      reason: null,
    },
    availability: {
      status: "missing_episodes",
      missingEpisodes: [{ id: "ep9", number: 9, title: "第9集", access: "paid", availableAt: null }],
      waitingEpisodes: [],
      localEpisodeNumbers: [1, 2],
      reason: null,
    },
  };
}
describe("Tencent video display", () => {
  it("renders variety periods by the verified source label and never compresses date ordinals into episode ranges", () => {
    const show = item();
    show.category = "variety";
    show.match = { ...show.match, state: "matched", title: "综艺节目", season: 2026 };
    show.detailError = null;
    show.episodes = [
      {
        id: "period1",
        number: 20261231,
        title: "正片",
        period: { date: "2026-12-31" },
        access: "vip",
        availableAt: null,
      },
      {
        id: "period2",
        number: 20270101,
        title: "正片",
        label: "2027-01-01正片",
        period: { date: "2027-01-01" },
        access: "paid",
        availableAt: null,
      },
    ];
    show.episodes[0]!.parts = [
      { id: "period1up", label: "上", title: "第1期上", access: "vip", availableAt: null },
      { id: "period1down", label: "下", title: "第1期下", access: "vip", availableAt: null },
    ];
    show.availability = {
      ...show.availability,
      status: "missing_episodes",
      missingEpisodes: show.episodes,
      localEpisodeNumbers: [],
    };
    render(TencentAnimeCard, { props: { item: show, busy: false } });
    expect(screen.getByText("缺少正片期数")).toBeInTheDocument();
    expect(screen.getByText("上下拆分正片（按逻辑期计数）")).toBeInTheDocument();
    expect(screen.getByText("缺少正片：2026-12-31、2027-01-01正片（额外付费）")).toBeInTheDocument();
    expect(screen.queryByText(/第 20261231/)).not.toBeInTheDocument();
    expect(screen.queryByText(/第 2026 季/)).not.toBeInTheDocument();
    expect(screen.queryByText(/20261231–20270101/)).not.toBeInTheDocument();
  });
  it("shows a missing film without episode or season language", () => {
    const film = item();
    film.category = "movie";
    film.detailError = null;
    film.availability.status = "missing_title";
    render(TencentAnimeCard, { props: { item: film, busy: false } });
    expect(screen.getByText("缺少影片")).toBeInTheDocument();
    expect(screen.queryByText(/缺少第/)).not.toBeInTheDocument();
    expect(screen.queryByText(/预计总集数/)).not.toBeInTheDocument();
  });
  it("keeps proven missing and stocked episodes visible while a different version awaits automatic verification", () => {
    const anime = item();
    anime.availability = {
      ...anime.availability,
      status: "missing_episodes",
      localEpisodeNumbers: [240, 241, 242],
      missingEpisodes: [{ id: "ep262", number: 262, title: "第262集", access: "vip", availableAt: null }],
      pendingEpisodes: [{ id: "ep263", number: 263, title: "第263集", access: "vip", availableAt: null }],
    };
    render(TencentAnimeCard, { props: { item: anime, busy: false } });
    expect(screen.getByText("缺少第 262 集")).toBeInTheDocument();
    expect(screen.getByText("待自动核验：第 263 集")).toBeInTheDocument();
    expect(screen.getByText("已确认入库：第 240–242 集")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "管理关联" })).not.toBeInTheDocument();
  });
  it("does not claim a complete library when one episode version remains unverified", () => {
    const anime = item();
    anime.availability = {
      ...anime.availability,
      status: "unknown",
      localEpisodeNumbers: [240, 241, 242],
      missingEpisodes: [],
      pendingEpisodes: [{ id: "ep263", number: 263, title: "第263集", access: "vip", availableAt: null }],
    };
    render(TencentAnimeCard, { props: { item: anime, busy: false } });
    expect(screen.getByText("等待上游资料")).toBeInTheDocument();
    expect(screen.getByText("待自动核验：第 263 集")).toBeInTheDocument();
    expect(screen.getByText("已确认入库：第 240–242 集")).toBeInTheDocument();
    expect(screen.queryByText("已入库", { exact: true })).not.toBeInTheDocument();
  });
  it("shows an absent season and only released episodes without requiring association management", () => {
    const anime = item();
    anime.match = { ...anime.match, state: "matched", title: "云海", season: 7, seasonMissing: true };
    anime.availability = {
      ...anime.availability,
      status: "missing_season",
      missingEpisodes: [1, 2, 3].map((number) => ({
        id: String(number),
        number,
        title: `第${number}集`,
        access: "vip",
        availableAt: null,
      })),
    };
    anime.episodes = [...anime.availability.missingEpisodes];
    anime.totalEpisodes = 52;
    render(TencentAnimeCard, { props: { item: anime, busy: false } });
    expect(screen.getByText("缺少第 7 季")).toBeInTheDocument();
    expect(screen.getByText("缺少第 1–3 集")).toBeInTheDocument();
    expect(screen.getByText("腾讯已上线：第 1–3 集")).toBeInTheDocument();
    expect(screen.queryByText("已关联 Emby 第 7 季")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "管理关联" })).not.toBeInTheDocument();
  });
  it("keeps duplicate inventory sources informational rather than adding episode counts", () => {
    const anime = item();
    anime.match.sources = [
      { libraryItemId: 1, rootId: 1, embyItemId: "s1", title: "动漫测试", rootName: "主库" },
      { libraryItemId: 2, rootId: 2, embyItemId: "s2", title: "动漫测试", rootName: "备份库" },
    ];
    render(TencentAnimeCard, { props: { item: anime, busy: false } });
    expect(screen.getByText("库存来源（2 处，不重复计算集数）")).toBeInTheDocument();
    expect(screen.getByText(/动漫测试 · 主库/)).toBeInTheDocument();
    expect(screen.getByText(/动漫测试 · 备份库/)).toBeInTheDocument();
    expect(screen.getByText("Emby 已收录（按腾讯集号）：1–2")).toBeInTheDocument();
  });
  it("distinguishes a matched season from an unverified episode directory", () => {
    const anime = item();
    anime.match = { ...anime.match, state: "matched", title: "云海", season: 5, episodeOffset: -100 };
    anime.availability = {
      ...anime.availability,
      status: "unknown",
      missingEpisodes: [],
      reason: "部分目录视频尚未确认类型",
    };
    render(TencentAnimeCard, { props: { item: anime, busy: false } });
    expect(screen.getByText("已关联 Emby 第 5 季")).toBeInTheDocument();
    expect(screen.getByText("等待上游资料")).toBeInTheDocument();
    expect(screen.getByText(/Emby：云海/)).toHaveTextContent("集数偏移 -100");
    expect(screen.queryByText("已入库", { exact: true })).not.toBeInTheDocument();
  });
  it("lists the source's explicitly excluded extra videos without including them in missing episodes", () => {
    const anime = item();
    anime.excludedExtras = [
      { id: "extra1", title: "第1–3集精彩合集", reason: "已确认合集视频" },
      { id: "extra2", title: "制作花絮", reason: "已确认幕后花絮" },
    ];
    render(TencentAnimeCard, { props: { item: anime, busy: false } });
    expect(screen.getByText("已排除 2 个附加视频（不计入缺集）")).toBeInTheDocument();
    expect(screen.getByText("第1–3集精彩合集")).toBeInTheDocument();
    expect(screen.getByText("已确认幕后花絮")).toBeInTheDocument();
    expect(screen.getByText(/缺少第/)).toHaveTextContent("缺少第 9（额外付费） 集");
  });
  it("does not describe movie or multi-season matches as one inferred season", () => {
    const anime = item();
    anime.match = {
      ...anime.match,
      state: "matched",
      season: 5,
      segments: [{ libraryItemId: 8, season: 5, sourceStart: 1, sourceEnd: null, episodeOffset: 0 }],
    };
    const view = render(TencentAnimeCard, { props: { item: anime, busy: false } });
    expect(screen.getByText("已关联 Emby 的 1 个季集区间")).toBeInTheDocument();
    expect(screen.queryByText("已关联 Emby 第 5 季")).not.toBeInTheDocument();
    view.unmount();
    render(TencentAnimeCard, {
      props: {
        item: { ...anime, match: { ...anime.match, targetType: "movie", segments: undefined, season: null } },
        busy: false,
      },
    });
    expect(screen.getByText("已关联 Emby 电影")).toBeInTheDocument();
    expect(screen.queryByText("已关联 Emby 第 5 季")).not.toBeInTheDocument();
  });
  it("labels automatically inferred segments as automatic and exposes their evidence", () => {
    const anime = item();
    anime.match = {
      ...anime.match,
      mode: "auto",
      evidence: ["元数据与分集区间一致"],
      confidence: "high",
      segments: [
        { libraryItemId: 1, season: 2, sourceStart: 101, sourceEnd: null, episodeOffset: -100, title: "第二季" },
      ],
    };
    render(TencentAnimeCard, { props: { item: anime, busy: false } });
    expect(screen.getByText("Emby：1 段关联 · 自动匹配")).toBeInTheDocument();
    expect(screen.getByText("元数据与分集区间一致")).toBeInTheDocument();
    expect(screen.getByText(/腾讯 101–持续更新 → 第二季/)).toHaveTextContent("偏移 -100");
    expect(screen.queryByText(/手动锁定/)).not.toBeInTheDocument();
  });
  it("renders an explicitly associated movie without a null season or invented feature", () => {
    const film = item();
    film.match = { ...film.match, targetType: "movie", title: "动漫剧场版", mode: "manual" };
    render(TencentAnimeCard, { props: { item: film, busy: false } });
    expect(screen.getByText("Emby 电影：动漫剧场版 · 手动锁定")).toBeInTheDocument();
    expect(screen.getByText(/来源正片尚待核实/)).toBeInTheDocument();
    expect(screen.queryByText(/第 null 季/)).not.toBeInTheDocument();
    expect(screen.queryByText(/来源正片已确认/)).not.toBeInTheDocument();
  });
  it("labels paid episodes, ranking movement and incomplete metadata", async () => {
    const view = render(TencentAnimeCard, { props: { item: item(), busy: false } });
    expect(screen.getByText(/缺少第 9（额外付费） 集/)).toBeInTheDocument();
    expect(screen.getByText(/热播榜 #2 · ↑6/)).toBeInTheDocument();
    expect(screen.getByText(/正在等待腾讯资料恢复/)).toBeInTheDocument();
    expect(screen.getByText(/尚未完整验证/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /腾讯详情/ })).toHaveAttribute(
      "href",
      "https://v.qq.com/x/cover/test123.html",
    );
    expect(screen.queryByRole("button", { name: "管理关联" })).not.toBeInTheDocument();
    const diagnostics = screen.getByText("高级诊断与纠正").closest("details")!;
    diagnostics.open = true;
    await fireEvent(diagnostics, new Event("toggle"));
    await fireEvent.click(screen.getByRole("button", { name: "管理关联" }));
    expect(view.emitted().match?.[0]).toEqual([item()]);
  });
  it("does not overwrite a settings draft during unchanged catalog polls", async () => {
    const settings = { enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 30 };
    const view = render(TencentAnimeSettings, { props: { settings, busy: false } });
    await fireEvent.update(screen.getByLabelText("入库等待（分钟）"), "60");
    await view.rerender({ settings: { ...settings } });
    await fireEvent.submit(screen.getByRole("button", { name: "保存设置", hidden: true }).closest("form")!);
    expect(view.emitted().save?.[0]).toEqual([{ ...settings, graceMinutes: 60 }]);
  });
});
