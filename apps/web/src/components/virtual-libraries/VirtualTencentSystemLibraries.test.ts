import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  TencentSystemLibraryAdminCatalog,
  TencentSystemLibraryAdminView,
  TencentSystemLibrarySummary,
} from "@emby-task-center/contracts/tencent-system-library";
import VirtualMarketView from "./VirtualMarketView.vue";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const summary: TencentSystemLibrarySummary = {
  key: "tencent:hot",
  board: "hot",
  boardLabel: "热播榜",
  syncState: "ok",
  lastSuccessAt: "2026-11-30T10:00:00.000Z",
  lastAttemptAt: "2026-11-30T10:00:00.000Z",
  error: null,
  workCount: 12,
  playerEntryCount: 40,
  categories: [],
  builtAt: "2026-11-30T10:00:00.000Z",
};
function adminView(overrides: Partial<TencentSystemLibraryAdminView> = {}): TencentSystemLibraryAdminView {
  return {
    id: "tencent-abc123",
    key: "tencent:hot",
    name: "腾讯视频 · 热播榜",
    description: "官方热播榜自动维护",
    published: true,
    posterImageTag: "poster-v1",
    posterAspectRatio: 16 / 9,
    summary,
    ...overrides,
  };
}
function adminCatalog(overrides: Partial<TencentSystemLibraryAdminCatalog> = {}): TencentSystemLibraryAdminCatalog {
  return {
    libraries: [adminView()],
    syncing: false,
    lastBuildAt: "2026-11-30T10:00:00.000Z",
    lastError: null,
    ...overrides,
  };
}
function renderAdmin(handler?: (url: string, init?: RequestInit) => Response | undefined) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const custom = handler?.(url, init);
    if (custom) return custom;
    if (url.endsWith("/tencent/refresh") && init?.method === "POST")
      return json(adminCatalog({ lastBuildAt: "2026-12-01T00:00:00.000Z" }));
    if (url.endsWith("/tencent")) return json(adminCatalog());
    if (init?.method === "PUT") return json({ library: adminView({ name: "腾讯视频 · 热播精选" }) });
    return json({ libraries: [] });
  });
  vi.stubGlobal("fetch", fetch);
  render(VirtualMarketView, { props: { requireAuth: vi.fn() } });
  return fetch;
}
async function expandPanel() {
  await fireEvent.click(screen.getByText("腾讯榜单系统库"));
  return screen.findByRole("textbox", { name: "媒体库名称" });
}

describe("Tencent ranking system library admin panel", () => {
  it("loads only when expanded and saves name edits with a clear dirty state", async () => {
    const fetch = renderAdmin();
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/tencent"))).toBe(false);
    await expandPanel();
    expect(fetch.mock.calls.some(([url]) => String(url) === "/api/virtual-library-market/tencent")).toBe(true);
    expect(screen.getByText("在线榜 12 部作品")).toBeTruthy();
    expect(screen.getByText("已保存")).toBeTruthy();
    await fireEvent.update(screen.getByRole("textbox", { name: "媒体库名称" }), "腾讯视频 · 热播精选");
    expect(screen.getByText("有未保存的更改")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("已保存，市场卡片会同步更新。");
    const put = fetch.mock.calls.find(
      ([url, init]) => init?.method === "PUT" && String(url) === "/api/virtual-library-market/tencent/tencent-abc123",
    )!;
    expect(JSON.parse(put[1]!.body as string)).toEqual({ name: "腾讯视频 · 热播精选" });
    expect(screen.getByRole("textbox", { name: "媒体库名称" })).toHaveValue("腾讯视频 · 热播精选");
  });

  it("toggles publication through the same save flow and refreshes synchronisation", async () => {
    const fetch = renderAdmin();
    await expandPanel();
    await fireEvent.click(screen.getByRole("button", { name: "下架 腾讯视频 · 热播榜" }));
    expect(screen.getByRole("button", { name: "上架 腾讯视频 · 热播榜" })).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) =>
            init?.method === "PUT" && String(url) === "/api/virtual-library-market/tencent/tencent-abc123",
        ),
      ).toBe(true),
    );
    const put = fetch.mock.calls.find(([, init]) => init?.method === "PUT")!;
    expect(JSON.parse(put[1]!.body as string)).toEqual({ published: false });
    const refreshButton = screen.getByRole("button", { name: "刷新同步" });
    await waitFor(() => expect(refreshButton).toBeEnabled());
    await fireEvent.click(refreshButton);
    await screen.findByText(/已刷新腾讯榜单系统库/);
    expect(
      fetch.mock.calls.some(([url, init]) => init?.method === "POST" && String(url).endsWith("/tencent/refresh")),
    ).toBe(true);
  });

  it("keeps unsaved edits and shows the error when a save fails", async () => {
    renderAdmin((_url, init) => (init?.method === "PUT" ? json({ message: "保存失败测试" }, 503) : undefined));
    await expandPanel();
    const name = screen.getByRole("textbox", { name: "媒体库名称" });
    await fireEvent.update(name, "未保存的新名称");
    await fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("alert")).toHaveTextContent("保存失败测试");
    expect(name).toHaveValue("未保存的新名称");
    expect(screen.getByText("有未保存的更改")).toBeTruthy();
  });

  it("uploads a replacement poster as raw bytes with its own content type", async () => {
    const file = new File(["image"], "poster.png", { type: "image/png" });
    const fetch = renderAdmin((url, init) =>
      init?.method === "PUT" && url.endsWith("/poster")
        ? json({ library: adminView({ posterImageTag: "new-tag" }) })
        : undefined,
    );
    await expandPanel();
    const row = screen.getByRole("article", { name: "腾讯视频 · 热播榜" });
    await fireEvent.change(within(row).getByLabelText("上传海报"), { target: { files: [file] } });
    await screen.findByText("海报已更新，市场卡片会同步显示。");
    const upload = fetch.mock.calls.find(([url, init]) => init?.method === "PUT" && String(url).endsWith("/poster"))!;
    expect(upload[0]).toBe("/api/virtual-library-market/tencent/tencent-abc123/poster");
    expect(upload[1]!.body).toBe(file);
    expect((upload[1]!.headers as Record<string, string>)["Content-Type"]).toBe("image/png");
    expect(within(row).getByRole("img")).toHaveAttribute(
      "src",
      "/api/virtual-library-market/tencent-abc123/poster?tag=new-tag",
    );
  });
});
