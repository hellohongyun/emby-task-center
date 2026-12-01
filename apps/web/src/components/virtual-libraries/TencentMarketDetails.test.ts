import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MarketLibrary } from "@emby-task-center/contracts/virtual-library-market";
import type {
  TencentSystemCategoryState,
  TencentSystemSyncState,
  TencentSystemViewer,
  TencentSystemWork,
} from "@emby-task-center/contracts/tencent-system-library";
import VirtualMarketView from "./VirtualMarketView.vue";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tencentLibrary: MarketLibrary = {
  id: "tencent-abc123",
  name: "腾讯视频 · 热播榜",
  collectionType: "mixed",
  sortOrder: 0,
  itemCount: 0,
  createdAt: "",
  updatedAt: "",
  published: true,
  posterImageTag: "poster-v1",
  description: "按腾讯视频官方热播榜自动维护的虚拟媒体库。",
  source: "tencent",
  authorName: "腾讯视频",
  authorAvatarUrl: null,
  owned: false,
  enabled: false,
  canSubscribe: true,
  tencent: {
    key: "tencent:hot",
    board: "hot",
    boardLabel: "热播榜",
    syncState: "ok",
    lastSuccessAt: "2026-11-30T10:00:00.000Z",
    workCount: 3,
  },
};
function makeWork(overrides: Partial<TencentSystemWork> = {}): TencentSystemWork {
  return {
    cid: "work-1",
    title: "斗罗大陆",
    year: 2024,
    category: "anime",
    rank: 3,
    ranks: [{ category: "anime", rank: 3 }],
    playback: "playable",
    playbackReason: null,
    targetSeason: 1,
    seasonLabel: "第 1 季",
    directoryScopeLabel: null,
    totalEpisodes: 12,
    releasedEpisodes: 10,
    missingEpisodeCount: 2,
    waitingEpisodeCount: 0,
    pendingEpisodeCount: 0,
    missingEpisodeLabels: ["第 5 集", "第 6 集"],
    holdingEpisodeCount: 8,
    posterEmbyItemId: "emby-anime-1",
    mappings: [
      {
        embyItemId: "emby-anime-1",
        type: "Series",
        title: "斗罗大陆",
        season: 1,
        seasonLabel: "第 1 季",
        playable: true,
      },
    ],
    sourceAvailability: null,
    ...overrides,
  };
}
const defaultWorks = () => [
  makeWork(),
  makeWork({
    cid: "work-2",
    title: "三体",
    year: 2023,
    category: "tv",
    rank: 2,
    ranks: [
      { category: "tv", rank: 2 },
      { category: "anime", rank: 5 },
    ],
    playback: "partial",
    playbackReason: "缺少第 2 季",
    seasonLabel: "第 2 季",
    missingEpisodeCount: 0,
    missingEpisodeLabels: [],
    waitingEpisodeCount: 3,
    pendingEpisodeCount: 2,
    posterEmbyItemId: null,
  }),
];
const categoryState = (
  category: TencentSystemCategoryState["category"],
  count: number,
  supported = true,
): TencentSystemCategoryState => ({
  category,
  supported,
  lastSuccessAt: "2026-11-30T10:00:00.000Z",
  lastAttemptAt: null,
  error: null,
  count,
});
const defaultViewer: TencentSystemViewer = {
  scope: "account",
  available: true,
  reason: null,
  playableWorkCount: 2,
  playableEntryCount: 5,
};
function detailsPayload(
  options: {
    works?: TencentSystemWork[];
    total?: number;
    viewer?: TencentSystemViewer;
    syncState?: TencentSystemSyncState;
    summaryError?: string | null;
    startIndex?: number;
  } = {},
) {
  const works = options.works ?? defaultWorks();
  const total = options.total ?? works.length;
  return {
    library: tencentLibrary,
    items: [],
    total,
    startIndex: options.startIndex ?? 0,
    limit: 40,
    tencent: {
      key: "tencent:hot",
      board: "hot",
      boardLabel: "热播榜",
      syncState: options.syncState ?? "ok",
      lastSuccessAt: "2026-11-30T10:00:00.000Z",
      lastAttemptAt: "2026-11-30T10:00:00.000Z",
      error: options.summaryError ?? null,
      workCount: total,
      playerEntryCount: 7,
      builtAt: "2026-11-30T10:00:00.000Z",
      categories: [
        categoryState("anime", 2),
        categoryState("tv", 1),
        categoryState("movie", 0, false),
        categoryState("variety", 1),
        categoryState("documentary", 0, false),
      ],
      viewer: options.viewer ?? defaultViewer,
      works,
      total,
      startIndex: options.startIndex ?? 0,
      limit: 40,
    },
  };
}
async function openDetails(detailsResponse: (url: string) => Response) {
  const fetch = vi.fn(async (url: string) =>
    url.includes("/details") ? detailsResponse(url) : json({ libraries: [tencentLibrary] }),
  );
  vi.stubGlobal("fetch", fetch);
  render(VirtualMarketView, { props: { personal: true, requireAuth: vi.fn() } });
  await fireEvent.click(await screen.findByRole("button", { name: "查看详情" }));
  const dialog = await screen.findByRole("dialog", { name: `${tencentLibrary.name} 详情` });
  return { dialog, fetch };
}

describe("Tencent ranking library details", () => {
  it("shows viewer-aware counters, flat category buttons and work playback states", async () => {
    const { dialog } = await openDetails(() => json(detailsPayload()));
    await within(dialog).findByRole("heading", { name: "斗罗大陆" });
    expect(within(dialog).getByText("腾讯片单 2 部作品")).toBeTruthy();
    expect(within(dialog).getByText("当前账号可播放 2 部")).toBeTruthy();
    expect(within(dialog).getByText("可见播放器条目 5 条")).toBeTruthy();
    const all = within(dialog).getByRole("button", { name: "全部" });
    expect(all).toHaveAttribute("aria-pressed", "true");
    const anime = within(dialog).getByRole("button", { name: /^动漫/ });
    expect(anime).toHaveAttribute("aria-pressed", "false");
    // 分类筛选必须是平铺按钮，不是下拉框。
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    const movie = within(dialog).getByRole("button", { name: /^电影/ });
    expect(movie).toBeDisabled();
    expect(movie).toHaveAttribute("title", "平台未提供");
    expect(within(dialog).getByText("动漫榜 #3")).toBeTruthy();
    expect(within(dialog).getByText("可播放", { exact: true })).toBeTruthy();
    expect(within(dialog).getByText("已确认缺失：第 5 集、第 6 集")).toBeTruthy();
    expect(within(dialog).getByText("电视剧 #2、动漫 #5")).toBeTruthy();
    expect(within(dialog).getByText("部分可播放")).toBeTruthy();
    expect(within(dialog).getByText("缺少第 2 季")).toBeTruthy();
    expect(within(dialog).getByText(/等待入库 3 项/)).toBeTruthy();
    expect(within(dialog).getByText(/待核验 2 项/)).toBeTruthy();
    expect(within(dialog).getByRole("img", { name: "斗罗大陆 海报" })).toHaveAttribute(
      "src",
      "/api/public/virtual-library-market/tencent-abc123/items/emby-anime-1/poster",
    );
    expect(within(dialog).getByRole("img", { name: "三体暂无海报" })).toBeTruthy();
  });

  it("refetches page zero when switching category and keeps the new selection", async () => {
    const { dialog, fetch } = await openDetails((url) => {
      if (url.includes("category=anime"))
        return json(detailsPayload({ works: [makeWork({ title: "动漫新作品" })], total: 2 }));
      return json(detailsPayload());
    });
    await within(dialog).findByRole("heading", { name: "斗罗大陆" });
    await fireEvent.click(within(dialog).getByRole("button", { name: /^动漫/ }));
    await within(dialog).findByRole("heading", { name: "动漫新作品" });
    expect(within(dialog).getByRole("button", { name: /^动漫/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).queryByRole("heading", { name: "斗罗大陆" })).toBeNull();
    const animeCall = fetch.mock.calls.find(([url]) => String(url).includes("category=anime"))!;
    expect(animeCall[0]).toContain("category=anime&startIndex=0");
    expect(animeCall[0]).toContain("limit=40");
  });

  it("pages with startIndex=40 and shows the second page without the old page", async () => {
    const { dialog, fetch } = await openDetails((url) =>
      json(
        url.includes("startIndex=40")
          ? detailsPayload({ works: [makeWork({ cid: "page-2", title: "第二页作品" })], total: 41, startIndex: 40 })
          : detailsPayload({ total: 41 }),
      ),
    );
    await within(dialog).findByRole("heading", { name: "斗罗大陆" });
    await fireEvent.click(within(dialog).getByRole("button", { name: "下一页" }));
    await within(dialog).findByRole("heading", { name: "第二页作品" });
    expect(within(dialog).queryByRole("heading", { name: "斗罗大陆" })).toBeNull();
    expect(fetch.mock.calls.some(([url]) => String(url).includes("startIndex=40"))).toBe(true);
    expect(within(dialog).getByText("第 2 / 2 页 · 共 41 部作品")).toBeTruthy();
  });

  it("explains an unavailable viewer reason without borrowing server counts", async () => {
    const { dialog } = await openDetails(() =>
      json(
        detailsPayload({
          viewer: {
            scope: "account",
            available: false,
            reason: "emby_account_required",
            playableWorkCount: null,
            playableEntryCount: null,
          },
        }),
      ),
    );
    const reason = await within(dialog).findByText(/请先绑定 Emby 账号/);
    expect(reason).toBeTruthy();
    expect(within(dialog).queryByText(/当前账号可播放/)).toBeNull();
    expect(within(dialog).queryByText(/实际播放器条目 7 条/)).toBeNull();
  });

  it("uses the server stock wording for an administrator viewer scope", async () => {
    const { dialog } = await openDetails(() =>
      json(
        detailsPayload({
          viewer: {
            scope: "server",
            available: true,
            reason: null,
            playableWorkCount: null,
            playableEntryCount: 7,
          },
        }),
      ),
    );
    await within(dialog).findByRole("heading", { name: "斗罗大陆" });
    expect(within(dialog).getByText("实际播放器条目 7 条")).toBeTruthy();
    expect(within(dialog).queryByText(/当前账号可播放/)).toBeNull();
  });

  it("falls back to a placeholder when a work poster fails to load", async () => {
    const { dialog } = await openDetails(() => json(detailsPayload()));
    const poster = await within(dialog).findByRole("img", { name: "斗罗大陆 海报" });
    await fireEvent.error(poster);
    expect(within(dialog).getByRole("img", { name: "斗罗大陆暂无海报" })).toBeTruthy();
    expect(within(dialog).queryByRole("img", { name: "斗罗大陆 海报" })).toBeNull();
  });

  it("maps known server error codes and retries the read", async () => {
    let attempts = 0;
    const { dialog } = await openDetails(() => {
      attempts += 1;
      return attempts === 1 ? json({ error: "virtual_library_not_found" }, 404) : json(detailsPayload());
    });
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("该媒体库已下架、被移除或无权查看");
    expect(alert).not.toHaveTextContent("virtual_library_not_found");
    await fireEvent.click(within(dialog).getByRole("button", { name: "重试读取内容" }));
    await within(dialog).findByRole("heading", { name: "斗罗大陆" });
  });

  it("closes on Escape and restores focus and body scroll", async () => {
    const { dialog } = await openDetails(() => json(detailsPayload()));
    await within(dialog).findByRole("heading", { name: "斗罗大陆" });
    await fireEvent.keyDown(within(dialog).getByRole("button", { name: "关闭媒体库详情" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.body.style.overflow).toBe("");
  });
});
