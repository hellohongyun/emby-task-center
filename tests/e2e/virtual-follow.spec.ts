import { expect, test } from "@playwright/test";
import { followedId, followedTitle, seedFollowSettings, startFollowFixture } from "./follow-fixture";
import { startIsolatedServer } from "./real-server";

test("follow groups split seasons, checks only aired episodes and persists the enabled library", async ({
  browser,
}) => {
  const app = await startIsolatedServer({ startUpstream: startFollowFixture, seedDatabase: seedFollowSettings });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === app.baseURL ? route.continue() : route.abort(),
    );
    const base = `${app.baseURL}/api/follow/libraries`;
    expect((await context.request.get(base)).status()).toBe(401);
    const login = await context.request.post(`${app.baseURL}/api/auth/login`, {
      data: { username: "admin", password: "admin123" },
    });
    expect(login.ok()).toBe(true);
    const libraryName = "我的孤星收藏";
    const created = await context.request.post(`${app.baseURL}/api/virtual-libraries`, {
      data: { name: libraryName, collectionType: "tvshows" },
    });
    expect(created.status()).toBe(201);
    const { library } = await created.json();
    const items = await context.request.post(`${app.baseURL}/api/virtual-libraries/${library.id}/items`, {
      data: { itemIds: ["follow-series-1", "follow-series-2"] },
    });
    expect(items.ok()).toBe(true);
    const page = await context.newPage();
    await page.goto(`${app.baseURL}/login/virtual-libraries`);
    const posterBase = `${app.baseURL}/api/virtual-libraries/${library.id}/items`;
    expect((await fetch(`${posterBase}/follow-series-2/poster`)).status).toBe(401);
    expect((await context.request.get(`${posterBase}/not-in-this-library/poster`)).status()).toBe(404);
    const addedPoster = page.getByRole("img", { name: "孤星纪事 第二季 海报" });
    await expect(addedPoster).toBeVisible();
    await expect.poll(() => addedPoster.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await page.getByRole("button", { name: "开启追更", exact: true }).click();
    await page.getByRole("link", { name: "查看追更", exact: true }).click();
    await expect(page).toHaveURL(/\/login\/follow/);
    await expect(page.getByRole("heading", { name: followedTitle, exact: true })).toHaveCount(1);
    const followPoster = page.getByRole("img", { name: `${followedTitle} 海报` });
    await expect(followPoster).toHaveAttribute("src", /follow-series-2\/poster/);
    await expect.poll(() => followPoster.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const list = page.getByRole("list", { name: "分季进度" });
    const first = list.getByRole("listitem").filter({ hasText: "第 1 季" });
    const second = list.getByRole("listitem").filter({ hasText: "第 2 季" });
    const third = list.getByRole("listitem").filter({ hasText: "第 3 季" });
    const fourth = list.getByRole("listitem").filter({ hasText: "第 4 季" });
    await expect(first).toContainText("目录 2 集 · 已核对入库 2 集");
    const catalogueProgress = first.locator("progress");
    await expect(catalogueProgress).toBeVisible();
    await expect(catalogueProgress).toHaveAttribute("max", "2");
    await expect(catalogueProgress).toHaveAttribute("value", "2");
    await expect(second.locator("progress")).toHaveAttribute("max", "3");
    await expect(second.locator("progress")).toHaveAttribute("value", "2");
    await expect(second).toContainText("缺 E02");
    await expect(second).toContainText("下一集 E04");
    await expect(third).toContainText("尚未开播");
    await expect(page.getByText("连载中", { exact: true })).toBeVisible();
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(390);
    const overview = page.getByRole("region", { name: `${libraryName}概览` });
    await expect(overview).toContainText("确认缺集");
    await expect(overview).toContainText("1 集");
    await expect(overview.getByText("系统会自动复查")).toHaveCount(0);
    await page.getByRole("button", { name: "待核验", exact: true }).click();
    await expect(page.getByText("没有符合当前筛选的作品。")).toBeVisible();
    await page.getByRole("button", { name: "有排期", exact: true }).click();
    await expect(second).toBeVisible();
    await page.getByRole("searchbox", { name: "搜索作品" }).fill("不存在的片名");
    await expect(page.getByText("没有符合当前筛选的作品。")).toBeVisible();
    await page.getByRole("button", { name: "清除筛选" }).click();
    await expect(second).toBeVisible();
    await page.setViewportSize({ width: 320, height: 800 });
    await expect(catalogueProgress).toBeVisible();
    const detailToggle = first.getByText("分集明细", { exact: true });
    await detailToggle.click();
    const detailsList = first.getByRole("list", { name: "分集匹配结果" });
    await expect(detailsList).toContainText("E01 · 启航");
    await expect(detailsList).toContainText("孤星纪事.E1.strm");
    await detailToggle.click();
    const secondDetails = second.getByText("分集明细", { exact: true });
    await secondDetails.click();
    const secondRows = second.getByRole("list", { name: "分集匹配结果" });
    await second.getByRole("button", { name: "日期未知" }).click();
    await expect(secondRows.getByRole("listitem")).toHaveCount(1);
    await expect(secondRows).toContainText("E05 · 未公布日期的分集");
    await expect(secondRows).toContainText("播出日期未知");
    await second.getByRole("button", { name: "目录外与待核验" }).click();
    await expect(second).toContainText("没有需要核验的文件或分集。");
    await secondDetails.click();
    await expect(fourth.getByText("暂无排期", { exact: true })).toBeVisible();
    await expect(fourth).not.toContainText(/待核验|缺 E\d|预计开播/);
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 390, height: 844 });

    const response = await context.request.get(base);
    const raw = await response.text();
    expect(raw).not.toContain("/private-catalog/");
    expect(raw).not.toContain("孤星纪事.E1.strm");
    expect(raw).not.toContain("unused-tmdb-artwork");
    expect(JSON.parse(raw).libraries[0].works[0]).toMatchObject({ tmdbId: followedId, match: "matched" });
    const details = `${base}/${library.id}/episodes?work=tv%3A${followedId}&season=1`;
    expect((await fetch(details)).status).toBe(401);
    const episodeResponse = await context.request.get(details);
    expect(episodeResponse.status()).toBe(200);
    const detailText = await episodeResponse.text();
    expect(detailText).not.toContain("/private-catalog/");
    expect(JSON.parse(detailText)).toMatchObject({
      total: 2,
      rows: [
        { number: 1, status: "owned", files: [{ name: "孤星纪事.E1.strm" }] },
        { number: 2, status: "owned" },
      ],
    });
    expect((await context.request.get(`${details}&offset=-1`)).status()).toBe(400);
    expect((await context.request.get(details.replace(`tv%3A${followedId}`, "tv%3A998"))).status()).toBe(404);
    const fixture = app.fixture as Awaited<ReturnType<typeof startFollowFixture>>;
    fixture.recover();
    fixture.premiere();
    await page.getByRole("button", { name: "立即检查", exact: true }).click();
    await expect(second).toContainText("已播 3/3 集已入库");
    await expect(second.getByText("已播已齐", { exact: true })).toBeVisible();
    await expect(second.locator("progress")).toHaveAttribute("max", "3");
    await expect(second.locator("progress")).toHaveAttribute("value", "3");
    await expect(second).not.toContainText("缺 E02");
    await expect(third).toContainText("已播 1 集 · 已入库 0 集");
    await expect(third).toContainText("缺 E01");
    const changes = page.getByRole("region", { name: "最近变化" });
    await expect(changes).toContainText("已补齐 1 集 · E02");
    await expect(changes).toContainText("新增缺集 1 集 · E01");

    await app.restart();
    await page.reload();
    await expect(second).toContainText("已播 3/3 集已入库");
    await expect(changes).toContainText("已补齐 1 集 · E02");
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByRole("navigation", { name: "追更虚拟库" })).toBeVisible();
    await page.goto(`${app.baseURL}/login/virtual-libraries`);
    await page.getByRole("button", { name: "关闭追更", exact: true }).click();
    await expect(page.getByRole("button", { name: "开启追更", exact: true })).toBeVisible();
    expect((await context.request.get(details)).status()).toBe(409);
    await page.goto(`${app.baseURL}/login/follow`);
    await expect(page.getByRole("heading", { name: "还没有开启追更的虚拟库" })).toBeVisible();
    expect(app.blockedRequests()).toEqual([]);
    expect(app.fixture.unexpected).toEqual([]);
  } finally {
    await context.close();
    await app.close();
  }
});
