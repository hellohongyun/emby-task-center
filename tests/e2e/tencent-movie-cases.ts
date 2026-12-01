import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import type { TencentAnimeCatalog } from "@emby-task-center/contracts/tencent-anime";
import { startIsolatedServer } from "./real-server";
import { animeIds, startTencentFixture } from "./tencent-fixture";

export function registerTencentMovieCases() {
  for (const missing of [false, true]) {
    test(
      missing
        ? "腾讯动漫电影：有效库存缺片自动识别、等待期与失败降级"
        : "腾讯动漫电影：严格自动关联唯一电影、网页显示与重启保留",
      async ({ browser }) => {
        test.setTimeout(90_000);
        let upstream!: Awaited<ReturnType<typeof startTencentFixture>>;
        const application = await startIsolatedServer({
          startUpstream: async () =>
            (upstream = await startTencentFixture(missing ? { movieMissing: true } : { movieOnly: true })),
          tencentFixture: true,
        });
        const context = await browser.newContext({ viewport: { width: 390, height: 860 } });
        const external: string[] = [];
        const errors: string[] = [];
        await context.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== application.baseURL && /^https?:$/.test(url.protocol)) {
            external.push(url.href);
            await route.abort();
          } else await route.continue();
        });
        const page = await context.newPage();
        page.on("pageerror", (error) => errors.push(error.message));
        const catalog = async () =>
          (await (await context.request.get(`${application.baseURL}/api/tencent-anime`)).json()) as TencentAnimeCatalog;
        const movie = async () => (await catalog()).items.find((item) => item.id === animeIds[0]);
        try {
          await page.goto(`${application.baseURL}/login/tencent-video`);
          await page.getByLabel("管理员账号").fill("admin");
          await page.getByLabel("管理员口令").fill("admin123");
          await page.getByRole("button", { name: "进入管理后台" }).click();
          await expect(page.getByRole("heading", { name: "腾讯视频", exact: true })).toBeVisible();
          await page.getByRole("button", { name: "立即同步", exact: true }).click();
          await expect.poll(async () => (await movie())?.availability.status).toBe(missing ? "waiting" : "available");
          const initial = await movie();
          expect(initial?.match.mode).toBe("auto");
          expect(initial?.match.targetType).toBe("movie");
          expect(initial?.match.state).toBe(missing ? "unmatched" : "matched");
          expect(initial?.feature?.access).toBe("paid");
          expect(initial?.episodes).toEqual([]);
          if (missing) {
            const settings = (await catalog()).settings;
            const saved = await context.request.put(`${application.baseURL}/api/tencent-anime/settings`, {
              data: { ...settings, graceMinutes: 0 },
            });
            expect(saved.ok()).toBe(true);
            await expect.poll(async () => (await movie())?.availability.status).toBe("missing_title");
          }
          await page.getByRole("button", { name: "刷新", exact: true }).click();
          const card = page
            .locator(".tx-card")
            .filter({ has: page.getByRole("heading", { name: "联动动漫电影", exact: true }) });
          await expect(card).toContainText(missing ? "整部缺失" : "已入库");
          if (!missing) {
            await expect(card).toContainText("Emby 电影");
            await expect(card).not.toContainText("手动锁定");
            const candidates = await (
              await context.request.get(
                `${application.baseURL}/api/tencent-anime/candidates?mediaType=movie&q=联动动漫电影`,
              )
            ).json();
            expect(candidates.items).toHaveLength(1);
            expect(candidates.items[0].libraryItemId).toBe(initial?.match.libraryItemId);
            expect(candidates.items[0].mediaType).toBe("movie");
          } else expect(initial?.match.libraryItemId).toBeNull();
          await card.getByText("查看作品资料", { exact: true }).click();
          await expect(card).toContainText("来源正片已确认");
          await expect(card).not.toContainText("第 null 季");
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
          mkdirSync(".local", { recursive: true });
          await page.screenshot({
            path: missing
              ? ".local/tencent-video-missing-movie-mobile.png"
              : ".local/tencent-video-auto-movie-mobile.png",
            fullPage: true,
          });
          if (!missing) {
            await application.restart();
            await expect.poll(async () => (await movie())?.availability.status).toBe("available");
            expect((await movie())?.match.mode).toBe("auto");
            await page.reload();
            await expect(card).toContainText("Emby 电影");
          } else {
            upstream.failTencent(true);
            expect((await context.request.post(`${application.baseURL}/api/tencent-anime/sync`)).status()).toBe(202);
            await expect.poll(async () => (await catalog()).syncing).toBe(false);
            const failed = await movie();
            expect(failed?.availability.status).toBe("unknown");
            expect(failed?.feature?.id).toBe("qafeature01");
            expect(failed?.match.mode).toBe("auto");
          }
          expect(application.blockedRequests()).toEqual([]);
          expect(upstream.unexpected).toEqual([]);
          expect(external).toEqual([]);
          expect(errors).toEqual([]);
        } finally {
          await context.close();
          await application.close();
        }
      },
    );
  }
}
