import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { TencentAnimeCatalog } from "@emby-task-center/contracts/tencent-anime";
import { startIsolatedServer } from "./real-server";
import { autoCloudId, autoMountainId, startTencentAutoFixture } from "./tencent-auto-fixture";

export function registerTencentAutoCases() {
  test("自动显示缺第七季与正作缺集，排除真人续作、分支及剪辑，拆分上下正片不重复计集", async ({ browser }) => {
    test.setTimeout(120_000);
    const app = await startIsolatedServer({ startUpstream: startTencentAutoFixture, tencentFixture: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 860 } });
    const external: string[] = [];
    const errors: string[] = [];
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
    const work = async (id: string) => (await catalog()).items.find((item) => item.id === id);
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
      await expect.poll(async () => (await work(autoCloudId))?.availability.status).toBe("missing_season");
      await expect
        .poll(async () => {
          const value = await work(autoMountainId);
          return {
            status: value?.availability.status,
            error: value?.detailError,
            reason: value?.availability.reason,
            match: value?.match.reason,
            complete: value?.episodesComplete,
            pending: value?.availability.pendingEpisodes?.map((episode) => episode.number),
          };
        })
        .toMatchObject({ status: "missing_episodes" });
      const cloud = await work(autoCloudId);
      const mountain = await work(autoMountainId);
      expect(cloud?.match.mode).toBe("auto");
      expect(cloud?.match.season).toBe(7);
      expect(cloud?.match.seasonMissing).toBe(true);
      expect(cloud?.match.embyItemId).toBe("auto-cloud");
      expect(cloud?.availability.missingEpisodes.map((item) => item.number)).toEqual([1, 2, 3]);
      expect(mountain?.match.mode).toBe("auto");
      expect(mountain?.match.embyItemId).toBe("auto-mountain");
      expect(mountain?.episodesComplete).toBe(true);
      expect(mountain?.episodes).toHaveLength(6);
      expect(mountain?.episodes.filter((item) => item.number === 4)).toHaveLength(1);
      expect(mountain?.availability.missingEpisodes.map((item) => item.number)).toEqual([6]);
      expect(mountain?.availability.missingEpisodes[0]?.access).toBe("paid");
      expect(mountain?.excludedExtras?.length ?? 0).toBeGreaterThanOrEqual(2);
      await page.getByRole("button", { name: "刷新", exact: true }).click();
      const cloudCard = page
        .locator(".tx-card")
        .filter({ has: page.getByRole("heading", { name: "云海 第七季", exact: true }) });
      const mountainCard = page
        .locator(".tx-card")
        .filter({ has: page.getByRole("heading", { name: "山川", exact: true }) });
      await expect(cloudCard).toContainText("缺少第 7 季");
      await expect(cloudCard).toContainText("腾讯已上线：第 1–2、3（额外付费） 集");
      await expect(mountainCard).toContainText("缺少第 6（额外付费） 集");
      expect(await page.getByRole("button", { name: "管理关联" }).count()).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      mkdirSync(".local", { recursive: true });
      await page.screenshot({ path: ".local/tencent-video-auto-season-mobile.png", fullPage: true });
      await app.restart();
      await page.reload();
      await expect(cloudCard).toContainText("缺少第 7 季");
      await expect(mountainCard).toContainText("缺少第 6（额外付费） 集");
      expect((await work(autoCloudId))?.match.mode).toBe("auto");
      expect((await work(autoMountainId))?.match.mode).toBe("auto");
      expect(mutations).toEqual([]);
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
