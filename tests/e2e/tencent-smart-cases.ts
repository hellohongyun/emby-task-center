import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { TencentAnimeCatalog } from "@emby-task-center/contracts/tencent-anime";
import { startIsolatedServer } from "./real-server";
import { smartAnimeId, smartExcludedIds, startTencentSmartFixture } from "./tencent-smart-fixture";
import { openTencentDiagnostics } from "./tencent-browser-actions";

export function registerTencentSmartCases() {
  test("腾讯年番跨首播年份智能关联S5、排除总集合集与真人动态漫、手动纠正优先并重启保留", async ({ browser }) => {
    test.setTimeout(120_000);
    const application = await startIsolatedServer({ startUpstream: startTencentSmartFixture, tencentFixture: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 860 } });
    const external: string[] = [];
    const errors: string[] = [];
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (/^https?:$/.test(url.protocol) && url.origin !== application.baseURL) {
        external.push(url.href);
        await route.abort();
      } else await route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    const catalog = async () =>
      (await (
        await context.request.get(`${application.baseURL}/api/tencent-anime?scope=all`)
      ).json()) as TencentAnimeCatalog;
    const anime = async () => (await catalog()).items.find((item) => item.id === smartAnimeId);
    try {
      await page.goto(`${application.baseURL}/login/tencent-video`);
      await page.getByLabel("管理员账号").fill("admin");
      await page.getByLabel("管理员口令").fill("admin123");
      await page.getByRole("button", { name: "进入管理后台" }).click();
      await expect(page.getByRole("heading", { name: "腾讯视频", exact: true })).toBeVisible();
      const settings = (await catalog()).settings;
      expect(
        (
          await context.request.put(`${application.baseURL}/api/tencent-anime/settings`, {
            data: { ...settings, graceMinutes: 0 },
          })
        ).ok(),
      ).toBe(true);
      await page.getByRole("button", { name: "立即同步", exact: true }).click();
      await expect.poll(async () => (await anime())?.match.season).toBe(5);
      const automatic = await anime();
      expect(automatic?.match.mode).toBe("auto");
      expect(automatic?.match.episodeOffset).toBe(0);
      expect(automatic?.match.embyItemId).toBe("smart-cloud-animation");
      expect(automatic?.match.confidence).toBe("high");
      expect(automatic?.match.evidence?.length).toBeGreaterThan(0);
      expect(automatic?.availability.missingEpisodes.map((episode) => episode.number)).toEqual([4]);
      expect(automatic?.availability.missingEpisodes[0]?.access).toBe("paid");
      expect(automatic?.episodesComplete).toBe(true);
      expect(automatic?.excludedExtras).toHaveLength(2);
      expect((await catalog()).items.some((item) => smartExcludedIds.includes(item.id))).toBe(false);
      expect((await catalog()).total).toBe(1);
      await page.getByRole("button", { name: "刷新", exact: true }).click();
      const card = page
        .locator(".tx-card")
        .filter({ has: page.getByRole("heading", { name: "云海年番", exact: true }) });
      await expect(card).toContainText("第 5 季");
      await expect(card).toContainText("缺少第 4（额外付费） 集");
      await expect(card).toContainText("匹配把握：高");
      await expect(card).toContainText("已关联 Emby 第 5 季");
      await expect(page.locator(".tx-card")).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      mkdirSync(".local", { recursive: true });
      await page.screenshot({ path: ".local/tencent-video-smart-s5-mobile.png", fullPage: true });
      await openTencentDiagnostics(card);
      await card.getByRole("button", { name: "管理关联", exact: true }).click();
      await expect(page.getByLabel("对应分季")).toHaveValue("5");
      await page.getByLabel("对应分季").selectOption("4");
      await page.getByRole("button", { name: "保存手动关联", exact: true }).click();
      await expect(card).toContainText("手动锁定");
      await expect.poll(async () => (await anime())?.match.season).toBe(4);
      await context.request.post(`${application.baseURL}/api/tencent-anime/sync`);
      await expect.poll(async () => (await catalog()).syncing).toBe(false);
      expect((await anime())?.match.mode).toBe("manual");
      expect((await anime())?.match.season).toBe(4);
      await application.restart();
      expect((await anime())?.match.mode).toBe("manual");
      expect((await anime())?.match.season).toBe(4);
      await page.reload();
      await expect(card).toContainText("第 4 季");
      await expect(card).toContainText("手动锁定");
      expect(application.blockedRequests()).toEqual([]);
      expect(application.fixture.unexpected).toEqual([]);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
      await application.close();
    }
  });
}
