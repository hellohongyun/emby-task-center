import { cleanup, fireEvent, render, screen, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defaultTencentAnimeSettings,
  type TencentAnimeCatalog,
  type TencentAnimeItem,
} from "@emby-task-center/contracts/tencent-anime";
import TencentVideoPage from "./TencentVideoPage.vue";
vi.mock("../state/app-services", () => ({ useAppServices: () => ({ requireAuth: vi.fn() }) }));
function work(status: "unknown" | "missing_episodes"): TencentAnimeItem {
  return {
    id: "mzc00200qarefresh",
    title: "自动更新动漫",
    year: 2026,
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
      embyItemId: "s1",
      title: "自动更新动漫",
      season: 1,
      episodeOffset: 0,
      candidates: [],
      reason: null,
    },
    availability: {
      status,
      missingEpisodes:
        status === "missing_episodes"
          ? [{ id: "e3", number: 3, title: "第3集", access: "vip", availableAt: null }]
          : [],
      waitingEpisodes: [],
      localEpisodeNumbers: [1, 2],
      reason: null,
    },
  };
}
function data(items: TencentAnimeItem[]): TencentAnimeCatalog {
  return {
    items,
    total: items.length,
    page: 1,
    pageSize: 24,
    boards: [],
    settings: { ...defaultTencentAnimeSettings },
    syncing: false,
  };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("Tencent automatic result presentation", () => {
  it("switches five categories without reusing old board statistics and labels unsupported movie charts honestly", async () => {
    let resolveMovie!: (response: Response) => void;
    const anime = {
      ...data([]),
      category: "anime",
      boards: [{ board: "hot", count: 55, lastSuccessAt: "2026-11-30T00:00:00Z", lastAttemptAt: null, error: null }],
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(anime))
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveMovie = resolve;
            }),
        ),
    );
    render(TencentVideoPage);
    await screen.findByText("热播榜 · 55 部");
    for (const label of ["动漫", "电视剧", "电影", "综艺", "纪录片"])
      expect(screen.getByRole("button", { name: new RegExp(`^${label}$`) })).toBeInTheDocument();
    const statusGroup = screen.getByRole("group", { name: "入库状态" });
    expect(within(statusGroup).getAllByRole("button").length).toBeGreaterThan(1);
    expect(within(statusGroup).queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "缺少分季" })).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: /^电影$/ }));
    expect(screen.queryByText("热播榜 · 55 部")).not.toBeInTheDocument();
    resolveMovie(
      Response.json({
        ...data([]),
        category: "movie",
        boards: [
          {
            board: "rising",
            count: 0,
            lastSuccessAt: null,
            lastAttemptAt: null,
            error: "unsupported",
            unsupported: true,
          },
        ],
      }),
    );
    await screen.findByText("飙升榜 · 平台未提供");
    expect(screen.queryByText("unsupported")).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "缺少分季" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("搜索电影")).toHaveValue("");
  });
  it("does not present old totals or titles as results of a newly selected filter after failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(data([work("unknown")])))
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(Response.json(data([]))),
    );
    render(TencentVideoPage);
    await screen.findByRole("heading", { name: "自动更新动漫" });
    await fireEvent.click(screen.getByRole("button", { name: "缺少分季" }));
    await screen.findByRole("alert");
    expect(screen.getByText("当前筛选尚未成功读取，正在等待最新查询结果。")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "自动更新动漫" })).not.toBeInTheDocument();
    expect(screen.queryByText("共 1 部作品")).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await screen.findByText("共 0 部作品");
    expect(screen.queryByText("当前筛选尚未成功读取，正在等待最新查询结果。")).not.toBeInTheDocument();
  });
  it("updates a waiting card to the real missing episode through background polling", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(data([work("unknown")])))
        .mockResolvedValue(Response.json(data([work("missing_episodes")]))),
    );
    render(TencentVideoPage);
    await vi.advanceTimersByTimeAsync(1);
    expect(screen.getByText("等待上游资料", { selector: "p" })).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(screen.getByText("缺少第 3 集")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "管理关联" })).not.toBeInTheDocument();
  });
});
