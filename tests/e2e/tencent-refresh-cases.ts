import { expect, test } from "@playwright/test";
import type { TencentAnimeCatalog } from "@emby-task-center/contracts/tencent-anime";
import { startIsolatedServer } from "./real-server";
import { compositeId, startTencentCompositeFixture } from "./tencent-composite-fixture";

export function registerTencentRefreshCases() {
  test("后台自动核验后页面自行显示缺11，恢复后自动移出缺集筛选，不需要刷新或关联", async ({ browser }) => {
    test.setTimeout(120_000);
    let upstream!: Awaited<ReturnType<typeof startTencentCompositeFixture>>;
    const app = await startIsolatedServer({
      startUpstream: async () => (upstream = await startTencentCompositeFixture()),
      tencentFixture: true,
    });
    const context = await browser.newContext({ viewport: { width: 390, height: 860 } });
    const unexpected: string[] = [];
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (/^https?:$/.test(url.protocol) && url.origin !== app.baseURL) {
        unexpected.push(url.href);
        await route.abort();
      } else await route.continue();
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.clock.install();
    const catalog = async () =>
      (await (await context.request.get(`${app.baseURL}/api/tencent-anime`)).json()) as TencentAnimeCatalog;
    const work = async () => (await catalog()).items.find((item) => item.id === compositeId);
    try {
      await page.goto(`${app.baseURL}/login/tencent-video`);
      await page.getByLabel("管理员账号").fill("admin");
      await page.getByLabel("管理员口令").fill("admin123");
      await page.getByRole("button", { name: "进入管理后台" }).click();
      await expect(page.getByRole("heading", { name: "腾讯视频", exact: true })).toBeVisible();
      const settings = (await catalog()).settings;
      expect(
        (
          await context.request.put(`${app.baseURL}/api/tencent-anime/settings`, {
            data: { ...settings, graceMinutes: 0 },
          })
        ).ok(),
      ).toBe(true);
      await context.request.post(`${app.baseURL}/api/tencent-anime/sync`);
      await expect.poll(async () => (await work())?.availability.status).toBe("available");
      await page.clock.fastForward(60_000);
      const card = page
        .locator(".tx-card")
        .filter({ has: page.getByRole("heading", { name: "星旅远征", exact: true }) });
      await expect(card).toContainText("已确认入库：第 1–12 集");
      upstream.dropSequelEpisodeFive(true);
      await context.request.post(`${app.baseURL}/api/library/roots/composite-anime/scan`);
      await context.request.post(`${app.baseURL}/api/tencent-anime/sync`);
      await expect.poll(async () => (await work())?.availability.status).toBe("missing_episodes");
      await page.clock.fastForward(60_000);
      await expect(card).toContainText("缺少第 11 集");
      await page
        .getByRole("group", { name: "入库状态" })
        .getByRole("button", { name: "缺少剧集", exact: true })
        .click();
      await expect(page.getByText("共 1 部作品", { exact: true })).toBeVisible();
      upstream.dropSequelEpisodeFive(false);
      await context.request.post(`${app.baseURL}/api/library/roots/composite-anime/scan`);
      await context.request.post(`${app.baseURL}/api/tencent-anime/sync`);
      await expect.poll(async () => (await work())?.availability.status).toBe("available");
      await page.clock.fastForward(60_000);
      await expect(page.getByText("共 0 部作品", { exact: true })).toBeVisible();
      await expect(card).toHaveCount(0);
      expect(await page.getByRole("button", { name: "管理关联" }).count()).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      expect(unexpected).toEqual([]);
      expect(errors).toEqual([]);
      expect(app.blockedRequests()).toEqual([]);
      expect(upstream.unexpected).toEqual([]);
    } finally {
      await context.close();
      await app.close();
    }
  });
}
