import { mkdirSync } from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { startIsolatedServer } from "./real-server";
import {
  seedTencentSystemLibraries,
  startTencentSystemFixture,
  tencentSystemCategories,
  tencentSystemCategoryButtonLabel,
} from "./tencent-system-fixture";

/**
 * 腾讯榜单系统虚拟库的浏览器验收（管理员媒体库市场）。
 *
 * 覆盖范围只到管理端网页：四张系统库卡片、查看者详情（平铺分类 + 分页片单）、管理面板的名称/上架/刷新同步。
 * 真实 Emby 客户端的播放（反代 /Views 投影、按账号可播放过滤）由服务端 HTTP 测试覆盖，浏览器测试不启动真实客户端。
 */

const adminUsername = "admin";
const adminPassword = "admin123";
const renamedHotLibrary = "我的热播榜";

async function loginAdmin(page: Page, baseURL: string) {
  await page.goto(`${baseURL}/login/virtual-libraries`);
  await page.getByLabel("管理员账号").fill(adminUsername);
  await page.getByLabel("管理员口令").fill(adminPassword);
  await page.getByRole("button", { name: "进入管理后台" }).click();
  await expect(page.getByRole("heading", { name: "我的虚拟媒体库", exact: true })).toBeVisible();
}

async function openMarket(page: Page) {
  await page
    .getByRole("navigation", { name: "虚拟媒体库功能" })
    .getByRole("button", { name: "媒体库市场", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "虚拟媒体库市场", exact: true })).toBeVisible();
  await expect(page.locator(".vmt-card")).toHaveCount(4);
}

async function noHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

test("admin market shows the four Tencent system libraries with snapshot details, filtered/paged works and management", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  mkdirSync(".local", { recursive: true });
  let seed!: ReturnType<typeof seedTencentSystemLibraries>;
  const application = await startIsolatedServer({
    seedDatabase(databasePath) {
      seed = seedTencentSystemLibraries(databasePath);
    },
    startUpstream: startTencentSystemFixture,
  });
  const context: BrowserContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const externalRequests: string[] = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (["http:", "https:"].includes(url.protocol) && url.origin !== application.baseURL) {
      externalRequests.push(url.origin + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  const baseURL = application.baseURL;
  const hotName = seed.hotName;
  try {
    // 1. 管理员登录 + 媒体库市场（默认 Tab 是「我的虚拟库」，必须显式切换）。
    await loginAdmin(page, baseURL);
    await openMarket(page);

    // 2. 四张系统库卡片：来源、在线榜作品数、最近成功与同步状态；卡片不出现账号级可播放数量。
    const cards = page.locator(".vmt-card");
    await expect(cards).toHaveCount(4);
    const cardTexts = await cards.allTextContents();
    expect(cardTexts.filter((text) => text.includes("腾讯视频系统"))).toHaveLength(4);
    for (const boardLabel of ["热播榜", "热搜榜", "飙升榜", "期待榜"])
      expect(cardTexts.join("\n")).toContain(boardLabel);
    expect(cardTexts.join("\n")).not.toContain("当前账号可播放");
    expect(cardTexts.join("\n")).not.toMatch(/可播放\s*\d+\s*部/);
    const marketGrid = page.locator(".vm-grid");
    const hotCard = marketGrid.getByRole("article", { name: hotName, exact: true });
    await expect(hotCard).toBeVisible();
    await expect(hotCard).toContainText(`在线榜 ${seed.workCount} 部作品`);
    await expect(hotCard).toContainText("最近成功：");
    await expect(hotCard.locator(".vmt-sync-row .vm-status").first()).toHaveText("正常");
    await expect(page.locator(".vmt-card .vmt-sync-row .vm-status").first()).toHaveText("正常");
    await expect(page.locator(".vmt-card .vmt-sync-row .vm-status").nth(1)).toHaveText("待同步");
    // 运行期重建检查：签名匹配时服务不会重写快照，卡片上的构建时间应保持种子值。
    const catalogResponse = await page.request.get(`${baseURL}/api/virtual-library-market/tencent`);
    expect(catalogResponse.status()).toBe(200);
    const catalog = (await catalogResponse.json()) as {
      lastBuildAt: string | null;
      libraries: Array<{ id: string; summary: { workCount: number; builtAt: string | null } }>;
    };
    expect(catalog.lastBuildAt).toBe(seed.builtAt);
    expect(catalog.libraries.find((library) => library.id === seed.hotId)?.summary.workCount).toBe(seed.workCount);

    // 3. 热播榜详情：平铺分类筛选（不是下拉框）、分页 45 部作品、播放结论与季/缺集信息。
    await hotCard.getByRole("button", { name: `查看 ${hotName} 详情`, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `${hotName} 详情`, exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "腾讯榜单库详情", exact: true })).toBeVisible();
    await expect(dialog.getByText(`腾讯片单 ${seed.workCount} 部作品`, { exact: true })).toBeVisible();
    await expect(dialog.locator("select")).toHaveCount(0);
    const categoryGroup = dialog.getByRole("group", { name: "腾讯榜单分类筛选" });
    await expect(categoryGroup.getByRole("button")).toHaveCount(6);
    await expect(categoryGroup.getByRole("button", { name: /^全部/ })).toHaveAttribute("aria-pressed", "true");
    for (const category of tencentSystemCategories) {
      const button = categoryGroup.getByRole("button", {
        name: new RegExp(`^${tencentSystemCategoryButtonLabel(category, 9)}`),
      });
      await expect(button).toBeVisible();
      await expect(button).toBeEnabled();
    }
    const works = dialog.getByRole("list", { name: "腾讯榜单作品" });
    await expect(works.getByRole("listitem")).toHaveCount(40);
    const playableWork = dialog.getByRole("listitem", { name: "示例剧", exact: true });
    await expect(playableWork).toBeVisible();
    await expect(playableWork.locator(".vmt-work-playback .vm-status")).toHaveText("可播放");
    await expect(playableWork).toContainText("动漫榜 #1");
    await expect(playableWork).toContainText("第 5 季");
    await expect(playableWork).toContainText("已确认缺失：第 3 集");
    const partialWork = dialog.getByRole("listitem", { name: "部分可播放剧", exact: true });
    await expect(partialWork.locator(".vmt-work-playback .vm-status")).toHaveText("部分可播放");
    await expect(partialWork).toContainText("第 1 季");
    await expect(partialWork).toContainText("等待入库 2 项");
    const pendingWork = dialog.getByRole("listitem", { name: "待核验电影", exact: true });
    await expect(pendingWork.locator(".vmt-work-playback .vm-status")).toHaveText("待核验");
    await expect(pendingWork).toContainText("待核验 1 项");
    await expect(pendingWork).toContainText("正在自动核验");
    const unavailableWork = dialog.getByRole("listitem", { name: "暂无可播放综艺", exact: true });
    await expect(unavailableWork.locator(".vmt-work-playback .vm-status")).toHaveText("暂无可播放内容");
    await expect(unavailableWork).toContainText("对应分季暂无已入库内容");
    await page.screenshot({
      path: ".local/tencent-system-libraries-details-1440.png",
      fullPage: false,
      animations: "disabled",
    });

    // 分类筛选会重新请求详情，只返回该分类的作品。
    await categoryGroup.getByRole("button", { name: /^电视剧/ }).click();
    await expect(works.getByRole("listitem")).toHaveCount(9);
    await expect(dialog.getByRole("listitem", { name: "部分可播放剧", exact: true })).toBeVisible();
    await expect(dialog.getByRole("listitem", { name: "示例剧", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("navigation", { name: "腾讯榜单作品分页" })).toHaveCount(0);
    await expect(categoryGroup.getByRole("button", { name: /^电视剧/ })).toHaveAttribute("aria-pressed", "true");
    await categoryGroup.getByRole("button", { name: /^全部/ }).click();
    await expect(works.getByRole("listitem")).toHaveCount(40);

    // 分页：第 1 页 40 部、第 2 页 5 部。
    const pagination = dialog.getByRole("navigation", { name: "腾讯榜单作品分页" });
    await expect(pagination).toContainText("第 1 / 2 页 · 共 45 部作品");
    await pagination.getByRole("button", { name: "下一页", exact: true }).click();
    await expect(works.getByRole("listitem")).toHaveCount(5);
    await expect(pagination).toContainText("第 2 / 2 页");
    await expect(dialog.getByRole("listitem", { name: "纪录片榜单作品 44", exact: true })).toBeVisible();
    await expect(pagination.getByRole("button", { name: "下一页", exact: true })).toBeDisabled();
    // 分页重渲染后焦点会落回 body；先聚焦弹窗内按钮，Escape 才能经弹窗的 keydown 监听关闭。
    await dialog.getByRole("button", { name: "关闭媒体库详情", exact: true }).focus();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.screenshot({
      path: ".local/tencent-system-libraries-market-1440.png",
      fullPage: true,
      animations: "disabled",
    });

    // 4. 管理面板：改名保存后重载页面，市场卡片标题持久化。
    const adminPanel = page.locator(".vmt-admin");
    const adminDetails = adminPanel.locator("details.vmt-admin-details");
    await adminDetails.locator("summary").click();
    const adminRows = adminPanel.locator(".vmt-admin-row");
    await expect(adminRows).toHaveCount(4);
    const hotRow = adminRows.first();
    await expect(hotRow).toHaveAttribute("aria-label", hotName);
    await expect(hotRow).toContainText(`在线榜 ${seed.workCount} 部作品`);
    await hotRow.getByLabel("媒体库名称").fill(renamedHotLibrary);
    const renameSaved = page.waitForResponse(
      (response) =>
        response.url().includes("/api/virtual-library-market/tencent/") && response.request().method() === "PUT",
    );
    await hotRow.getByRole("button", { name: "保存", exact: true }).click();
    expect((await renameSaved).status()).toBe(200);
    await expect(hotRow.getByRole("status")).toContainText("已保存，市场卡片会同步更新。");
    await expect(hotRow).toHaveAttribute("aria-label", renamedHotLibrary);
    await adminDetails.locator("summary").click();
    await page.reload();
    await expect(page.getByRole("heading", { name: "我的虚拟媒体库", exact: true })).toBeVisible();
    await openMarket(page);
    const renamedCard = page.locator(".vm-grid").getByRole("article", { name: renamedHotLibrary, exact: true });
    await expect(renamedCard).toBeVisible();
    await expect(renamedCard).toContainText(`在线榜 ${seed.workCount} 部作品`);

    // 5. 下架后市场卡片消失，重新上架后卡片恢复（管理员市场也只看已上架）。
    await adminPanel.locator("details.vmt-admin-details summary").click();
    await expect(adminRows).toHaveCount(4);
    const renamedRow = adminRows.first();
    await expect(renamedRow).toHaveAttribute("aria-label", renamedHotLibrary);
    await renamedRow.getByRole("button", { name: `下架 ${renamedHotLibrary}`, exact: true }).click();
    const unpublishSaved = page.waitForResponse(
      (response) =>
        response.url().includes("/api/virtual-library-market/tencent/") && response.request().method() === "PUT",
    );
    await renamedRow.getByRole("button", { name: "保存", exact: true }).click();
    expect((await unpublishSaved).status()).toBe(200);
    await expect(page.locator(".vmt-card")).toHaveCount(3);
    await expect(page.locator(".vm-grid").getByRole("article", { name: renamedHotLibrary, exact: true })).toHaveCount(
      0,
    );
    await renamedRow.getByRole("button", { name: `上架 ${renamedHotLibrary}`, exact: true }).click();
    const republishSaved = page.waitForResponse(
      (response) =>
        response.url().includes("/api/virtual-library-market/tencent/") && response.request().method() === "PUT",
    );
    await renamedRow.getByRole("button", { name: "保存", exact: true }).click();
    expect((await republishSaved).status()).toBe(200);
    await expect(page.locator(".vmt-card")).toHaveCount(4);
    await expect(page.locator(".vm-grid").getByRole("article", { name: renamedHotLibrary, exact: true })).toBeVisible();
    await page.screenshot({
      path: ".local/tencent-system-libraries-admin-1440.png",
      fullPage: true,
      animations: "disabled",
    });

    // 6. 响应式：390px 下无横向溢出，详情仍是平铺分类按钮而不是下拉框。
    await page.setViewportSize({ width: 390, height: 844 });
    await noHorizontalOverflow(page);
    await page.screenshot({
      path: ".local/tencent-system-libraries-market-390.png",
      fullPage: true,
      animations: "disabled",
    });
    const mobileCard = page.locator(".vm-grid").getByRole("article", { name: renamedHotLibrary, exact: true });
    await mobileCard.getByRole("button", { name: `查看 ${renamedHotLibrary} 详情`, exact: true }).click();
    const mobileDialog = page.getByRole("dialog", { name: `${renamedHotLibrary} 详情`, exact: true });
    await expect(mobileDialog).toBeVisible();
    const mobileCategories = mobileDialog.getByRole("group", { name: "腾讯榜单分类筛选" });
    await expect(mobileCategories).toBeVisible();
    await expect(mobileCategories.getByRole("button")).toHaveCount(6);
    await expect(mobileDialog.locator("select")).toHaveCount(0);
    await noHorizontalOverflow(page);
    await page.screenshot({
      path: ".local/tencent-system-libraries-details-390.png",
      fullPage: false,
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
    await expect(mobileDialog).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 900 });
    await noHorizontalOverflow(page);

    // 7. 手动刷新同步：接口 202、无错误提示，后台按空腾讯数据重建快照且不报错。
    const refreshButton = page.locator(".vmt-admin").getByRole("button", { name: "刷新同步", exact: true });
    const refreshResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/virtual-library-market/tencent/refresh") &&
        response.request().method() === "POST",
    );
    await refreshButton.click();
    expect((await refreshResponse).status()).toBe(202);
    await expect(
      page.locator(".vmt-admin").getByRole("status").filter({ hasText: "已刷新腾讯榜单系统库" }),
    ).toBeVisible();
    await expect(page.locator(".vmt-admin").getByRole("alert")).toHaveCount(0);
    const readCatalog = async () =>
      (await (await page.request.get(`${baseURL}/api/virtual-library-market/tencent`)).json()) as {
        lastBuildAt: string | null;
        lastError: string | null;
        libraries: Array<{ id: string; summary: { builtAt: string | null } }>;
      };
    await expect.poll(async () => (await readCatalog()).lastBuildAt, { timeout: 20_000 }).not.toBe(seed.builtAt);
    const rebuiltCatalog = await readCatalog();
    expect(rebuiltCatalog.lastError).toBeNull();
    expect(rebuiltCatalog.libraries.find((library) => library.id === seed.hotId)?.summary.builtAt).not.toBe(
      seed.builtAt,
    );

    // 8. 隔离：浏览器没有外部请求，服务端也没有访问隔离上游之外的地址。
    expect(externalRequests).toEqual([]);
    expect(application.blockedRequests()).toEqual([]);
    expect(application.fixture.unexpected).toEqual([]);
  } finally {
    await context.close();
    await application.close();
  }
});
