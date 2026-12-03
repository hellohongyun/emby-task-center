import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { startIsolatedServer } from "./real-server";

/** Real built app + migrated temporary SQLite; Emby and TMDB use local HTTP fixtures.
 * Run: pnpm build && pnpm exec playwright test -c playwright.real.config.ts
 * No production .env, external TMDB/Emby/SMTP, or old STRM/Webhook flows.
 */
let application: Awaited<ReturnType<typeof startIsolatedServer>>;
let context: BrowserContext;
let page: Page;
const browserExternalRequests: string[] = [];

async function login() {
  await page.goto(`${application.baseURL}/login`);
  const password = page.getByLabel("管理员口令");
  await expect(password.or(page.locator(".app-shell"))).toBeVisible();
  if (await password.isVisible()) {
    await page.getByLabel("管理员账号").fill("admin");
    await password.fill("admin123");
    await page.getByRole("button", { name: "进入管理后台" }).click();
  }
  await expect(page.locator(".app-shell")).toBeVisible();
}

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  application = await startIsolatedServer();
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== application.baseURL && ["http:", "https:"].includes(url.protocol)) {
      browserExternalRequests.push(url.origin + url.pathname);
      await route.abort();
    } else await route.continue();
  });
  page = await context.newPage();
});
test.afterAll(async () => {
  try {
    await context?.close();
    if (application) {
      expect(application.blockedRequests(), "Server must not attempt external network requests").toEqual([]);
      expect(browserExternalRequests, "Browser must not attempt external network requests").toEqual([]);
      expect(application.fixture.unexpected, "Unexpected Emby requests").toEqual([]);
    }
  } finally {
    await application?.close();
  }
});

test("health and PWA resources come from the compiled app", async () => {
  const health = await context.request.get(`${application.baseURL}/health`);
  expect(health.status()).toBe(200);
  for (const path of [
    "/manifest.json",
    "/sw.js",
    "/icons/icon-192.png",
    "/icons/icon-512.png",
    "/icons/icon-maskable-512.png",
  ]) {
    const response = await context.request.get(application.baseURL + path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"], path).not.toContain("text/html");
  }
});

test("admin auth rejects wrong credentials and keeps the dashboard session on reload", async () => {
  const session = `${application.baseURL}/api/auth/session`;
  expect((await context.request.get(session)).status()).toBe(401);
  await page.goto(`${application.baseURL}/login`);
  await page.getByLabel("管理员账号").fill("admin");
  await page.getByLabel("管理员口令").fill("wrong-password");
  await page.getByRole("button", { name: "进入管理后台" }).click();
  await expect(page.getByText("管理员口令不正确。")).toBeVisible();
  await page.getByLabel("管理员口令").fill("admin123");
  await page.getByRole("button", { name: "进入管理后台" }).click();
  await expect(page.locator(".app-shell")).toBeVisible();
  expect((await context.request.get(session)).status()).toBe(204);
  await page.reload();
  await expect(page.getByRole("heading", { name: "数据总览", exact: true })).toBeVisible();
});

test("Emby fixture is scanned and paged media appear through real API and UI", async () => {
  await login();
  await expect
    .poll(async () => {
      const response = await context.request.get(`${application.baseURL}/api/library/roots`);
      return (await response.json()).roots?.[0]?.lastScanStatus;
    })
    .toBe("completed");
  await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "媒体库", exact: true }).click();
  await expect(page.getByRole("heading", { name: "隔离测试电影库" })).toBeVisible();
  await expect(page.getByRole("button", { name: "查看 隔离测试电影", exact: true })).toBeVisible();
  const scan = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/library/roots/fixture-movies/scan") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "立即扫描", exact: true }).click();
  const scanResponse = await scan;
  expect(scanResponse.status()).toBe(200);
  expect((await scanResponse.json()).discoveredCount).toBe(1);
  await expect(page.getByText("1 个条目 · 1 个作品", { exact: true })).toBeVisible();
  expect(application.fixture.hits.some((hit) => hit.path === "/Library/VirtualFolders")).toBe(true);
  expect(application.fixture.hits.some((hit) => hit.path === "/Items")).toBe(true);
});

test("retired bookmarks redirect to the dashboard and retired APIs are unavailable", async () => {
  for (const path of ["/login/tasks", "/login/missing-episodes", "/login/tencent-video"]) {
    await page.goto(application.baseURL + path);
    await expect(page).toHaveURL(`${application.baseURL}/login`);
    await expect(page.getByRole("heading", { name: "数据总览", exact: true })).toBeVisible();
  }
  const retiredButton = { name: /^(?:缺集(?:总览)?|任务(?:中心)?|腾讯视频)$/ };
  await expect(page.getByRole("navigation", { name: "主导航" }).getByRole("button", retiredButton)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^(?:媒体任务|近期任务)$/ })).toHaveCount(0);
  const dashboard = await context.request.get(`${application.baseURL}/api/dashboard`);
  expect(dashboard.status()).toBe(200);
  const { summary } = await dashboard.json();
  expect(summary).toMatchObject({ library: { roots: 1, items: 1 }, members: { total: 0 } });
  expect(summary).not.toHaveProperty("tasks");
  expect(summary).not.toHaveProperty("recentTasks");
  const system = await context.request.get(`${application.baseURL}/api/system/status`);
  expect(system.status()).toBe(200);
  expect(await system.json()).toMatchObject({ rootCount: 1 });

  await page.setViewportSize({ width: 390, height: 844 });
  try {
    const mobileNav = page.getByRole("navigation", { name: "移动导航" });
    await expect(mobileNav).toBeVisible();
    await expect(mobileNav.getByRole("button", retiredButton)).toHaveCount(0);
    await mobileNav.getByRole("button", { name: "更多菜单" }).click();
    const menu = page.getByRole("dialog", { name: "更多功能" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("button", retiredButton)).toHaveCount(0);
    await menu.getByRole("button", { name: "关闭更多菜单" }).click();
  } finally {
    await page.setViewportSize({ width: 1280, height: 800 });
  }

  for (const [method, path] of [
    ["GET", "/api/missing-episodes"],
    ["GET", "/api/missing-episodes/emby-link"],
    ["POST", "/api/missing-episodes/scan"],
    ["POST", "/api/missing-episodes/delete"],
    ["GET", "/api/tasks"],
    ["POST", "/api/tasks"],
    ["POST", "/api/tasks/batch-delete"],
    ["PUT", "/api/tasks/1/tmdb"],
    ["GET", "/api/tasks/1/settings"],
    ["DELETE", "/api/tasks/1"],
    ["GET", "/api/activity"],
    ["GET", "/api/tmdb/search?q=fixture"],
    ["GET", "/api/tencent-anime"],
    ["GET", "/api/tencent-anime/candidates"],
    ["PUT", "/api/tencent-anime/settings"],
    ["PUT", "/api/tencent-anime/example/match"],
    ["POST", "/api/tencent-anime/sync"],
    ["GET", "/api/virtual-library-market/tencent"],
    ["POST", "/api/virtual-library-market/tencent/refresh"],
    ["PUT", "/api/virtual-library-market/tencent/example"],
  ] as const) {
    const response = await context.request.fetch(application.baseURL + path, { method });
    expect(response.status(), `${method} ${path}`).toBe(404);
  }
});

test("current settings navigation reads persisted configuration without secrets", async () => {
  await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "系统设置", exact: true }).click();
  await expect(page.getByRole("heading", { name: "系统设置", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "并发超限升级", exact: true })).toBeVisible();
  const response = await context.request.get(`${application.baseURL}/api/settings`);
  expect(response.status()).toBe(200);
  const settings = await response.json();
  const entries = settings.groups.flatMap(
    (group: { settings: Array<{ key: string; value: unknown; hasValue: boolean }> }) => group.settings,
  );
  const keys = entries.map((entry: { key: string }) => entry.key);
  expect(keys).toContain("library.scanMode");
  expect(keys).not.toContain("library.missingGraceHours");
  expect(keys).not.toContain("library.airProgressRefreshMinutes");
  expect(keys).not.toContain("tasks.movieRetentionHours");
  expect(keys).not.toContain("library.missingEpisodeScanIntervalMinutes");
  expect(keys).not.toContain("emby.webUrl");
  expect(entries.find((entry: { key: string }) => entry.key === "emby.apiKey")).toMatchObject({
    value: "****",
    hasValue: true,
  });
  expect(JSON.stringify(settings)).not.toContain("local-fixture-only");
});

test("admin logout revokes access and does not authenticate the member portal", async () => {
  for (const path of ["/api/public/library/list", "/api/public/trending"]) {
    expect((await context.request.get(application.baseURL + path)).status(), path).toBe(401);
  }
  await page.getByRole("button", { name: "退出登录", exact: true }).first().click();
  await expect(page.getByLabel("管理员口令")).toBeVisible();
  expect((await context.request.get(`${application.baseURL}/api/auth/session`)).status()).toBe(401);
  await page.goto(application.baseURL + "/");
  await expect(page.getByRole("heading", { name: "登录 / 开通会员" })).toBeVisible();
  await expect(page.getByRole("button", { name: "查看 隔离测试电影 详情" })).toHaveCount(0);
});
