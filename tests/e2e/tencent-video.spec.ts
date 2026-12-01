import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { TencentAnimeCatalog } from "@emby-task-center/contracts/tencent-anime";
import { startIsolatedServer } from "./real-server";
import { animeIds, startTencentFixture } from "./tencent-fixture";
import { registerTencentMovieCases } from "./tencent-movie-cases";
import { registerTencentSmartCases } from "./tencent-smart-cases";
import { registerTencentAutoCases } from "./tencent-auto-cases";
import { openTencentDiagnostics } from "./tencent-browser-actions";
import { registerTencentCompositeCases } from "./tencent-composite-cases";
import { registerTencentRefreshCases } from "./tencent-refresh-cases";
import { registerTencentFourBoardCases } from "./tencent-four-board-cases";
import { registerTencentCategoryCases } from "./tencent-category-cases";

registerTencentMovieCases();
registerTencentSmartCases();
registerTencentAutoCases();
registerTencentCompositeCases();
registerTencentRefreshCases();
registerTencentFourBoardCases();
registerTencentCategoryCases();

test("腾讯视频独立页：真实HTTP采集、库存关联、缺集、下榜保留及重启", async ({ browser }) => {
  test.setTimeout(120_000);
  let upstream!: Awaited<ReturnType<typeof startTencentFixture>>;
  const application = await startIsolatedServer({
    startUpstream: async () => (upstream = await startTencentFixture()),
    tencentFixture: true,
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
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
    (await (
      await context.request.get(`${application.baseURL}/api/tencent-anime?scope=all`)
    ).json()) as TencentAnimeCatalog;
  try {
    expect((await context.request.get(`${application.baseURL}/api/tencent-anime`)).status()).toBe(401);
    await page.goto(`${application.baseURL}/login/tencent-video`);
    await page.getByLabel("管理员账号").fill("admin");
    await page.getByLabel("管理员口令").fill("admin123");
    await page.getByRole("button", { name: "进入管理后台" }).click();
    await expect(page.getByRole("heading", { name: "腾讯视频", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "腾讯视频分类" }).getByRole("button")).toHaveCount(5);
    await expect(page.getByRole("navigation", { name: "动漫榜单" }).getByRole("button")).toHaveCount(5);
    const statusGroup = page.getByRole("group", { name: "入库状态" });
    await expect(statusGroup.getByRole("button", { name: "全部", exact: true })).toBeVisible();
    expect(await statusGroup.getByRole("button").count()).toBeGreaterThan(8);
    await expect(statusGroup.getByRole("combobox")).toHaveCount(0);
    await page.getByRole("button", { name: "同步设置", exact: true }).click();
    await page.getByLabel("入库等待（分钟）").fill("0");
    await page.getByRole("button", { name: "保存设置", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "保存" })).toBeVisible();
    await page.getByRole("button", { name: "立即同步", exact: true }).click();
    await expect.poll(async () => (await catalog()).syncing).toBe(false);
    await expect
      .poll(async () => (await catalog()).items.find((item) => item.id === animeIds[0])?.availability.status)
      .toBe("missing_episodes");
    await page.getByRole("button", { name: "刷新", exact: true }).click();
    const anime = page
      .locator(".tx-card")
      .filter({ has: page.getByRole("heading", { name: "联动动漫", exact: true }) });
    await expect(anime.getByText("缺少第 3（额外付费） 集", { exact: true })).toBeVisible();
    await expect(page.locator(".tx-card").filter({ hasText: "联动未入库动漫" })).toContainText("整部缺失");
    await expect(page.locator(".tx-card").filter({ hasText: "联动期待动漫" })).toContainText("待上线");
    const columns = await page
      .locator(".tx-catalog")
      .evaluate((element) => getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length);
    expect(columns).toBe(2);
    await expect(anime.getByText("查看作品资料", { exact: true })).toBeVisible();
    await openTencentDiagnostics(anime);
    await anime.getByRole("button", { name: "管理关联", exact: true }).click();
    await expect(page.getByLabel("Emby 作品")).toContainText("联动动漫");
    const candidates = await (
      await context.request.get(`${application.baseURL}/api/tencent-anime/candidates?q=联动动漫`)
    ).json();
    expect(candidates.items).toHaveLength(1);
    await page.getByLabel("Emby 作品").selectOption(String(candidates.items[0].libraryItemId));
    await page.getByRole("button", { name: "保存手动关联", exact: true }).click();
    await expect(anime).toContainText("手动锁定");
    mkdirSync(".local", { recursive: true });
    await page.screenshot({ path: ".local/tencent-video-desktop.png", fullPage: true });
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 860 });
      await page.getByRole("button", { name: "更多菜单", exact: true }).click();
      await page.getByRole("button", { name: "腾讯视频", exact: true }).click();
      await expect(page.getByRole("heading", { name: "腾讯视频", exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      if (width === 390) {
        await expect(page.locator(".tx-card").first()).toBeVisible();
        await expect(statusGroup.getByRole("button", { name: "全部", exact: true })).toBeVisible();
        const mobileColumns = await page
          .locator(".tx-catalog")
          .evaluate((element) => getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length);
        expect(mobileColumns).toBe(1);
        await page.screenshot({ path: ".local/tencent-video-mobile.png", fullPage: true });
      }
    }
    upstream.dropTitles(true);
    await context.request.post(`${application.baseURL}/api/tencent-anime/sync`);
    await expect.poll(async () => (await catalog()).syncing).toBe(false);
    expect((await catalog()).total).toBe(3);
    await page.getByRole("group", { name: "收录范围" }).getByRole("button", { name: "累计收录" }).click();
    await expect(page.locator(".tx-card").filter({ hasText: "联动期待动漫" })).toContainText("已下榜");
    upstream.failTencent(true);
    await context.request.post(`${application.baseURL}/api/tencent-anime/sync`);
    await expect.poll(async () => (await catalog()).syncing).toBe(false);
    const failed = await catalog();
    expect(failed.total).toBe(3);
    expect(failed.boards.find((board) => board.board === "search")?.error).toContain("503");
    expect(failed.items.find((item) => item.id === animeIds[0])?.availability.status).toBe("unknown");
    expect(failed.items.find((item) => item.id === animeIds[0])?.episodes).toHaveLength(4);
    await application.restart();
    const restarted = await catalog();
    expect(restarted.total).toBe(3);
    expect(restarted.settings.graceMinutes).toBe(0);
    expect(restarted.items.find((item) => item.id === animeIds[0])?.match.mode).toBe("manual");
    expect(application.blockedRequests()).toEqual([]);
    expect(upstream.unexpected).toEqual([]);
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await application.close();
  }
});

test("腾讯连续目录通过网页分段映射到两个 Emby 分季并持久保存", async ({ browser }) => {
  test.setTimeout(90_000);
  const application = await startIsolatedServer({
    startUpstream: () => startTencentFixture({ multiSeason: true }),
    tencentFixture: true,
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 860 } });
  const page = await context.newPage();
  const catalog = async () =>
    (await (await context.request.get(`${application.baseURL}/api/tencent-anime`)).json()) as TencentAnimeCatalog;
  try {
    await page.goto(`${application.baseURL}/login/tencent-video`);
    await page.getByLabel("管理员账号").fill("admin");
    await page.getByLabel("管理员口令").fill("admin123");
    await page.getByRole("button", { name: "进入管理后台" }).click();
    await expect(page.getByRole("heading", { name: "腾讯视频", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "立即同步", exact: true }).click();
    await expect
      .poll(async () => (await catalog()).items.find((item) => item.id === animeIds[0])?.match.state)
      .toBe("ambiguous");
    await page.getByRole("button", { name: "刷新", exact: true }).click();
    const card = page.locator(".tx-card").filter({ has: page.getByRole("heading", { name: "联动动漫", exact: true }) });
    await openTencentDiagnostics(card);
    await card.getByRole("button", { name: "管理关联", exact: true }).click();
    await page.getByRole("button", { name: "跨季或多作品区间关联" }).click();
    const candidates = await (
      await context.request.get(`${application.baseURL}/api/tencent-anime/candidates?q=联动动漫`)
    ).json();
    const first = page.getByRole("group", { name: "第 1 段", exact: true });
    await first
      .getByRole("combobox", { name: /^本段 Emby 作品/ })
      .selectOption(String(candidates.items[0].libraryItemId));
    await first.getByLabel("腾讯结束集").fill("2");
    await page.getByRole("button", { name: "添加映射区间" }).click();
    const second = page.getByRole("group", { name: "第 2 段", exact: true });
    await second
      .getByRole("combobox", { name: /^本段 Emby 作品/ })
      .selectOption(String(candidates.items[0].libraryItemId));
    await second.getByLabel("本段分季").selectOption("2");
    await second.getByLabel("腾讯起始集").fill("3");
    await second.getByLabel("本段集数偏移").fill("-2");
    await page.getByRole("button", { name: "保存多段关联" }).click();
    await expect(card).toContainText("已入库");
    expect((await catalog()).items.find((item) => item.id === animeIds[0])?.match.segments).toHaveLength(2);
    await page.reload();
    await openTencentDiagnostics(card);
    await card.getByRole("button", { name: "管理关联", exact: true }).click();
    await expect(page.getByRole("group", { name: "第 2 段", exact: true }).getByLabel("本段集数偏移")).toHaveValue(
      "-2",
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: ".local/tencent-video-mapping-mobile.png", fullPage: true });
    expect(application.blockedRequests()).toEqual([]);
    expect(application.fixture.unexpected).toEqual([]);
  } finally {
    await context.close();
    await application.close();
  }
});

test("动漫单正片由用户明确关联电影，刷新保留且来源失败停止确定判断", async ({ browser }) => {
  test.setTimeout(90_000);
  let upstream!: Awaited<ReturnType<typeof startTencentFixture>>;
  const application = await startIsolatedServer({
    startUpstream: async () => (upstream = await startTencentFixture({ movie: true })),
    tencentFixture: true,
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 860 } });
  const page = await context.newPage();
  const catalog = async () =>
    (await (await context.request.get(`${application.baseURL}/api/tencent-anime`)).json()) as TencentAnimeCatalog;
  try {
    await page.goto(`${application.baseURL}/login/tencent-video`);
    await page.getByLabel("管理员账号").fill("admin");
    await page.getByLabel("管理员口令").fill("admin123");
    await page.getByRole("button", { name: "进入管理后台" }).click();
    await expect(page.getByRole("heading", { name: "腾讯视频", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "立即同步", exact: true }).click();
    await expect
      .poll(async () => (await catalog()).items.find((item) => item.id === animeIds[0])?.availability.status)
      .toBe("needs_review");
    await page.getByRole("button", { name: "刷新", exact: true }).click();
    const card = page
      .locator(".tx-card")
      .filter({ has: page.getByRole("heading", { name: "联动动漫电影", exact: true }) });
    await openTencentDiagnostics(card);
    await card.getByRole("button", { name: "管理关联", exact: true }).click();
    await page.getByLabel("关联目标类型").selectOption("movie");
    const candidates = await (
      await context.request.get(`${application.baseURL}/api/tencent-anime/candidates?q=联动动漫电影&mediaType=movie`)
    ).json();
    expect(candidates.items).toHaveLength(1);
    expect(candidates.items[0].mediaType).toBe("movie");
    await page
      .getByRole("combobox", { name: /^对应 Emby 电影/ })
      .selectOption(String(candidates.items[0].libraryItemId));
    await page.getByRole("button", { name: "保存电影关联", exact: true }).click();
    await expect(card).toContainText("已入库");
    await expect(card).toContainText("Emby 电影");
    expect((await catalog()).items.find((item) => item.id === animeIds[0])?.feature?.access).toBe("paid");
    await page.reload();
    await openTencentDiagnostics(card);
    await card.getByRole("button", { name: "管理关联", exact: true }).click();
    await expect(page.getByLabel("关联目标类型")).toHaveValue("movie");
    await expect(page.getByLabel("对应分季")).not.toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: ".local/tencent-video-movie-mobile.png", fullPage: true });
    upstream.failTencent(true);
    await context.request.post(`${application.baseURL}/api/tencent-anime/sync`);
    await expect.poll(async () => (await catalog()).syncing).toBe(false);
    const failed = (await catalog()).items.find((item) => item.id === animeIds[0]);
    expect(failed?.availability.status).toBe("unknown");
    expect(failed?.feature?.id).toBe("qafeature01");
    expect(application.blockedRequests()).toEqual([]);
    expect(application.fixture.unexpected).toEqual([]);
  } finally {
    await context.close();
    await application.close();
  }
});
