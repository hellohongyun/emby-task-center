import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import VirtualMarketView from "./VirtualMarketView.vue";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tencentLibrary = {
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
    workCount: 12,
  },
};
const localLibrary = {
  id: "shared",
  name: "精选",
  collectionType: "mixed",
  sortOrder: 1,
  itemCount: 3,
  createdAt: "",
  updatedAt: "",
  published: true,
  authorName: "作者",
  owned: false,
  enabled: true,
  canSubscribe: true,
};

describe("Tencent ranking cards in the existing market", () => {
  it("renders Tencent system libraries with sync state and online work count only", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ libraries: [tencentLibrary, localLibrary] })));
    render(VirtualMarketView, { props: { personal: true, requireAuth: vi.fn() } });
    const card = await screen.findByRole("article", { name: tencentLibrary.name });
    expect(within(card).getByText("腾讯视频系统")).toBeTruthy();
    expect(within(card).getByText("热播榜", { exact: true })).toBeTruthy();
    expect(within(card).getByText("正常")).toBeTruthy();
    expect(within(card).getByText("在线榜 12 部作品")).toBeTruthy();
    expect(within(card).getByText(/最近成功：/)).toBeTruthy();
    expect(within(card).getByText(tencentLibrary.description)).toBeTruthy();
    expect(within(card).getByRole("img")).toHaveAttribute(
      "src",
      "/api/public/virtual-library-market/tencent-abc123/poster?tag=poster-v1",
    );
    // 卡片只承诺「在线榜作品数」，不能把它当作可播放数量展示。
    expect(within(card).queryByText(/可播放/)).toBeNull();
    expect(within(card).getByRole("button", { name: "查看详情" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "启用媒体库" })).toBeTruthy();
  });

  it("enables a Tencent system library through the shared subscription endpoint", async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "PUT" ? json({ enabled: true }) : json({ libraries: [tencentLibrary] }),
    );
    vi.stubGlobal("fetch", fetch);
    render(VirtualMarketView, { props: { personal: true, requireAuth: vi.fn() } });
    const card = await screen.findByRole("article", { name: tencentLibrary.name });
    await fireEvent.click(within(card).getByRole("button", { name: "启用媒体库" }));
    await within(card).findByRole("button", { name: "关闭媒体库" });
    const put = fetch.mock.calls.find(([, init]) => init?.method === "PUT")!;
    expect(put[0]).toBe("/api/public/virtual-library-market/tencent-abc123/subscription");
    expect(JSON.parse(put[1]!.body as string)).toEqual({ enabled: true });
    expect(within(card).getByText("已启用", { exact: true })).toBeTruthy();
    await screen.findByText("已启用「腾讯视频 · 热播榜」，播放器刷新后显示。");
  });

  it("includes Tencent cards in market search, status filters and counts", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ libraries: [tencentLibrary, localLibrary] })));
    render(VirtualMarketView, { props: { personal: true, requireAuth: vi.fn() } });
    await screen.findByRole("article", { name: tencentLibrary.name });
    expect(screen.getByRole("button", { name: "已启用 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "未启用 1" })).toBeTruthy();
    await fireEvent.update(screen.getByRole("searchbox", { name: "搜索市场" }), "腾讯视频");
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("article", { name: tencentLibrary.name })).toBeTruthy();
    await fireEvent.update(screen.getByRole("searchbox", { name: "搜索市场" }), "");
    await fireEvent.click(screen.getByRole("button", { name: "未启用 1" }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("article", { name: tencentLibrary.name })).toBeTruthy();
  });

  it("keeps the previous enabled state and shows the failure when a save fails", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ libraries: [tencentLibrary] }))
      .mockResolvedValueOnce(json({ message: "保存失败测试" }, 503));
    vi.stubGlobal("fetch", fetch);
    render(VirtualMarketView, { props: { personal: true, requireAuth: vi.fn() } });
    const card = await screen.findByRole("article", { name: tencentLibrary.name });
    await fireEvent.click(within(card).getByRole("button", { name: "启用媒体库" }));
    await waitFor(() => expect(within(card).getByRole("alert").textContent).toContain("保存失败测试"));
    expect(within(card).getByText("未启用", { exact: true })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "启用媒体库" })).toBeEnabled();
  });
});
