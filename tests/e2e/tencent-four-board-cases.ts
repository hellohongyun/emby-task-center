import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { TencentAnimeCatalog } from "@emby-task-center/contracts/tencent-anime";
import { startIsolatedServer } from "./real-server";
import { animeIds, startTencentFixture } from "./tencent-fixture";

export function registerTencentFourBoardCases() {
  test("腾讯原生四榜独立发布、同CID四徽标去重、单榜失败与空榜重上榜、重启保留", async ({ browser }) => {
    test.setTimeout(120_000);
    let upstream!: Awaited<ReturnType<typeof startTencentFixture>>;
    const app = await startIsolatedServer({
      startUpstream: async () => (upstream = await startTencentFixture({ nativeRanks: true })),
      tencentFixture: true,
    });
    const context = await browser.newContext({ viewport: { width: 390, height: 860 } });
    const external: string[] = [];
    const errors: string[] = [];
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (/^https?:$/.test(url.protocol) && url.origin !== app.baseURL) {
        external.push(url.href);
        await route.abort();
      } else await route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    const catalog = async (query = "scope=all") =>
      (await (await context.request.get(`${app.baseURL}/api/tencent-anime?${query}`)).json()) as TencentAnimeCatalog;
    const synchronize = async () => {
      expect((await context.request.post(`${app.baseURL}/api/tencent-anime/sync`)).status()).toBe(202);
      await expect.poll(async () => (await catalog()).syncing).toBe(false);
    };
    try {
      await page.goto(`${app.baseURL}/login/tencent-video`);
      await page.getByLabel("管理员账号").fill("admin");
      await page.getByLabel("管理员口令").fill("admin123");
      await page.getByRole("button", { name: "进入管理后台" }).click();
      await expect(page.getByRole("heading", { name: "腾讯视频", exact: true })).toBeVisible();
      await synchronize();
      const initial = await catalog();
      expect(initial.total).toBe(3);
      expect(initial.boards).toHaveLength(4);
      for (const board of initial.boards) {
        expect(board.lastSuccessAt).not.toBeNull();
        expect(board.error).toBeNull();
      }
      expect(initial.items.find((item) => item.id === animeIds[0])?.ranks).toHaveLength(4);
      expect(initial.items.find((item) => item.id === animeIds[2])?.availability.status).toBe("upcoming");
      await page.getByRole("button", { name: "刷新", exact: true }).click();
      const shared = page
        .locator(".tx-card")
        .filter({ has: page.getByRole("heading", { name: "联动动漫", exact: true }) });
      for (const label of ["热播榜", "热搜榜", "飙升榜", "期待榜"])
        await expect(shared.locator(".tx-tag").filter({ hasText: label })).toHaveCount(1);
      const tabs = page.getByRole("navigation", { name: "动漫榜单" });
      for (const [name, count] of [
        ["热播榜", 2],
        ["热搜榜", 3],
        ["飙升榜", 2],
        ["期待榜", 2],
      ] as const) {
        await tabs.getByRole("button", { name, exact: true }).click();
        await expect(page.getByText(`共 ${count} 部作品`, { exact: true })).toBeVisible();
      }
      const expectCard = page
        .locator(".tx-card")
        .filter({ has: page.getByRole("heading", { name: "联动期待动漫", exact: true }) });
      await expect(expectCard).toContainText("待上线");
      await expect(expectCard).not.toContainText("整部缺失");
      upstream.failNativeRank("hot", true);
      upstream.setNativeRank("rising", [animeIds[1]!, animeIds[0]!]);
      await synchronize();
      const failed = await catalog();
      expect(failed.boards.find((board) => board.board === "hot")?.error).toContain("503");
      expect(
        failed.items.find((item) => item.id === animeIds[0])?.ranks.find((rank) => rank.board === "hot"),
      ).toMatchObject({ rank: 1, current: true });
      expect(
        failed.items.find((item) => item.id === animeIds[0])?.ranks.find((rank) => rank.board === "rising"),
      ).toMatchObject({ rank: 2, previousRank: 1, current: true });
      upstream.failNativeRank("hot", false);
      upstream.setNativeRank("hot", []);
      await synchronize();
      const empty = await catalog("board=hot&scope=current");
      expect(empty.total).toBe(0);
      expect(empty.boards.find((board) => board.board === "hot")).toMatchObject({ count: 0, error: null });
      upstream.setNativeRank("hot", [animeIds[0]!, animeIds[1]!]);
      await synchronize();
      expect(
        (await catalog()).items.find((item) => item.id === animeIds[0])?.ranks.find((rank) => rank.board === "hot"),
      ).toMatchObject({ rank: 1, previousRank: null, current: true });
      await tabs.getByRole("button", { name: "全部榜单", exact: true }).click();
      await expect(page.getByText("共 3 部作品", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      mkdirSync(".local", { recursive: true });
      await page.screenshot({ path: ".local/tencent-video-four-boards-mobile.png", fullPage: true });
      await app.restart();
      const reopened = await catalog();
      expect(reopened.total).toBe(3);
      for (const board of reopened.boards) expect(board.error).toBeNull();
      expect(reopened.items.find((item) => item.id === animeIds[0])?.ranks).toHaveLength(4);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
      expect(app.blockedRequests()).toEqual([]);
      expect(upstream.unexpected).toEqual([]);
    } finally {
      await context.close();
      await app.close();
    }
  });
}
