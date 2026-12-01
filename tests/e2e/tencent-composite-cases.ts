import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { TencentAnimeCatalog } from "@emby-task-center/contracts/tencent-anime";
import { startIsolatedServer } from "./real-server";
import { compositeId, startTencentCompositeFixture } from "./tencent-composite-fixture";

export function registerTencentCompositeCases() {
  test("跨作绝对编号自动生成四段，源片名冒号变体与重启保持1–12已入库", async ({ browser }) => {
    test.setTimeout(120_000);
    let upstream!: Awaited<ReturnType<typeof startTencentCompositeFixture>>;
    const app = await startIsolatedServer({
      startUpstream: async () => (upstream = await startTencentCompositeFixture()),
      tencentFixture: true,
    });
    const context = await browser.newContext({ viewport: { width: 390, height: 860 } });
    const errors: string[] = [];
    const external: string[] = [];
    const mutations: string[] = [];
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "PUT" && /\/match$/.test(url.pathname)) mutations.push(url.pathname);
      if (/^https?:$/.test(url.protocol) && url.origin !== app.baseURL) {
        external.push(url.href);
        await route.abort();
      } else await route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    const catalog = async () =>
      (await (await context.request.get(`${app.baseURL}/api/tencent-anime?scope=all`)).json()) as TencentAnimeCatalog;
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
      await page.getByRole("button", { name: "立即同步", exact: true }).click();
      await expect.poll(async () => (await work())?.availability.status).toBe("available");
      const initial = await work();
      expect(initial?.match.mode).toBe("auto");
      expect(initial?.match.method).toBe("cross_work_episode_identity");
      expect(
        initial?.match.segments?.map((segment, index) => [
          segment.embyItemId,
          segment.season,
          segment.sourceStart,
          // No authoritative season length is supplied; the final interval may remain open.
          segment.sourceEnd ?? (index === 3 ? 12 : null),
          segment.episodeOffset,
        ]),
      ).toEqual([
        ["composite-original", 1, 1, 3, 0],
        ["composite-original", 2, 4, 6, 0],
        ["composite-sequel", 1, 7, 9, -6],
        ["composite-sequel", 2, 10, 12, -6],
      ]);
      expect(initial?.availability.localEpisodeNumbers).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
      expect(initial?.availability.missingEpisodes).toEqual([]);
      await page.getByRole("button", { name: "刷新", exact: true }).click();
      const card = page.locator(".tx-card").filter({ has: page.getByRole("heading", { name: /^星旅[：:]?远征$/ }) });
      await expect(card).toContainText("4 段关联 · 自动匹配");
      await expect(card).toContainText("已确认入库：第 1–12 集");
      await card.getByText("查看作品资料", { exact: true }).click();
      await expect(card).toContainText("星旅：远征");
      expect(await page.getByRole("button", { name: "管理关联" }).count()).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      mkdirSync(".local", { recursive: true });
      await page.screenshot({ path: ".local/tencent-video-composite-mobile.png", fullPage: true });
      upstream.setTitle("星旅：远征");
      await context.request.post(`${app.baseURL}/api/tencent-anime/sync`);
      await expect.poll(async () => (await catalog()).syncing).toBe(false);
      expect((await work())?.match.mode).toBe("auto");
      expect((await work())?.match.segments).toHaveLength(4);
      expect((await work())?.availability.status).toBe("available");
      upstream.dropSequelEpisodeFive(true);
      expect((await context.request.post(`${app.baseURL}/api/library/roots/composite-anime/scan`)).ok()).toBe(true);
      expect((await context.request.post(`${app.baseURL}/api/tencent-anime/sync`)).status()).toBe(202);
      await expect.poll(async () => (await work())?.availability.status).toBe("missing_episodes");
      expect((await work())?.availability.missingEpisodes.map((episode) => episode.number)).toEqual([11]);
      expect((await work())?.availability.localEpisodeNumbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12]);
      expect((await work())?.match.mode).toBe("auto");
      await page.getByRole("button", { name: "刷新", exact: true }).click();
      await expect(card).toContainText("缺少第 11 集");
      await expect(card).not.toContainText("整部缺失");
      upstream.dropSequelEpisodeFive(false);
      expect((await context.request.post(`${app.baseURL}/api/library/roots/composite-anime/scan`)).ok()).toBe(true);
      expect((await context.request.post(`${app.baseURL}/api/tencent-anime/sync`)).status()).toBe(202);
      await expect.poll(async () => (await work())?.availability.status).toBe("available");
      expect((await work())?.availability.localEpisodeNumbers).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
      await app.restart();
      await expect.poll(async () => (await work())?.availability.status).toBe("available");
      expect((await work())?.match.segments).toHaveLength(4);
      expect(mutations).toEqual([]);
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
