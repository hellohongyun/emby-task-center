import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { startIsolatedServer } from "./real-server";
import { startTencentCategoryFixture } from "./tencent-category-fixture";
import {
  tencentCategories,
  tencentCategoryLabels,
  type TencentAnimeCatalog,
} from "@emby-task-center/contracts/tencent-anime";
export function registerTencentCategoryCases() {
  test("五类独立切换、电影/纪录片未提供榜单、综艺上下期正片与附加内容独立", async ({ browser }) => {
    test.setTimeout(120_000);
    let upstream!: Awaited<ReturnType<typeof startTencentCategoryFixture>>;
    const app = await startIsolatedServer({
      startUpstream: async () => (upstream = await startTencentCategoryFixture()),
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
    const catalog = async (category = "anime") =>
      (await (
        await context.request.get(`${app.baseURL}/api/tencent-anime?category=${category}`)
      ).json()) as TencentAnimeCatalog;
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
      await expect.poll(async () => [...(await catalog()).items].length).toBe(1);
      await expect.poll(async () => (await catalog()).syncing).toBe(false);
      await page.getByRole("button", { name: "刷新", exact: true }).click();
      for (const category of tencentCategories) {
        const response = await catalog(category);
        expect(response.category).toBe(category);
        expect(response.total).toBe(1);
        expect(response.items[0]?.category ?? "anime").toBe(category);
        if (category === "tv" || category === "documentary") {
          expect(response.items[0]?.episodesComplete).toBe(true);
          expect(response.items[0]?.episodes.map((episode) => episode.number)).toEqual([1, 2]);
        }
        if (category === "movie") {
          expect(response.items[0]?.feature?.id).toBe("qacatmoviepositive");
          expect(response.items[0]?.episodes).toEqual([]);
        }
        await page
          .getByRole("navigation", { name: "腾讯视频分类" })
          .getByRole("button", { name: tencentCategoryLabels[category], exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: `五类${tencentCategoryLabels[category]}测试`, exact: true }),
        ).toBeVisible();
      }
      await page
        .getByRole("navigation", { name: "腾讯视频分类" })
        .getByRole("button", { name: "电影", exact: true })
        .click();
      await expect(page.getByText("飙升榜 · 平台未提供", { exact: true })).toBeVisible();
      await expect(page.getByText("飙升榜 · 平台未提供", { exact: true })).toBeDisabled();
      expect(await page.getByRole("option", { name: "缺少分季" }).count()).toBe(0);
      await expect(page.getByRole("group", { name: "入库状态" }).getByRole("button", { name: "缺少分季" })).toHaveCount(
        0,
      );
      await page
        .getByRole("navigation", { name: "腾讯视频分类" })
        .getByRole("button", { name: "纪录片", exact: true })
        .click();
      await expect(page.getByText("期待榜 · 平台未提供", { exact: true })).toBeVisible();
      await page
        .getByRole("navigation", { name: "腾讯视频分类" })
        .getByRole("button", { name: "综艺", exact: true })
        .click();
      const card = page.locator(".tx-card");
      await expect(card).toContainText("腾讯已上线正片：");
      await expect(card).not.toContainText("第 2026");
      const show = (await catalog("variety")).items[0];
      expect(show?.episodesComplete).toBe(true);
      expect(show?.episodes).toHaveLength(2);
      expect(show?.episodes[0]?.parts).toHaveLength(2);
      expect(show?.excludedExtras).toHaveLength(2);
      expect(show?.match.method).toBe("period_identity");
      expect(show?.availability.status).toBe("available");
      expect(show?.match.episodeLinks?.map((link) => [link.season, link.number])).toEqual([
        [2026, 10],
        [2026, 11],
        [2026, 12],
      ]);
      mkdirSync(".local", { recursive: true });
      await page.screenshot({ path: ".local/tencent-video-categories-variety-mobile.png", fullPage: true });
      upstream.dropVarietyLower(true);
      expect((await context.request.post(`${app.baseURL}/api/library/roots/cat-variety/scan`)).ok()).toBe(true);
      await context.request.post(`${app.baseURL}/api/tencent-anime/sync`);
      await expect.poll(async () => (await catalog("variety")).items[0]?.availability.status).toBe("missing_episodes");
      const missing = (await catalog("variety")).items[0]!;
      expect(missing.availability.missingEpisodes.map((episode) => episode.period?.issue)).toEqual([1]);
      expect(missing.availability.missingEpisodes[0]?.label).toContain("缺下篇");
      expect(missing.episodes.find((episode) => episode.period?.issue === 1)?.label ?? "").not.toContain("缺下篇");
      expect(missing.availability.localEpisodeNumbers).toEqual([2]);
      expect(missing.episodes.find((episode) => episode.period?.issue === 2)?.access).toBe("paid");
      await page.getByRole("button", { name: "刷新", exact: true }).click();
      await expect(card).toContainText("缺少正片：");
      await expect(card).toContainText("缺下篇");
      await expect(card).not.toContainText("第 2026");
      await page.screenshot({ path: ".local/tencent-video-period-missing-mobile.png", fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
      expect(app.blockedRequests()).toEqual([]);
      expect(app.fixture.unexpected).toEqual([]);
    } finally {
      await context.close();
      await app.close();
    }
  });
}
