import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { startIsolatedServer } from "./real-server";

let application: Awaited<ReturnType<typeof startIsolatedServer>>;
let context: BrowserContext;
let page: Page;
const external: string[] = [];
test.describe.configure({ mode: "serial" });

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
const navigate = (name: string) =>
  page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name, exact: true }).click();

test.beforeAll(async ({ browser }) => {
  application = await startIsolatedServer();
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== application.baseURL && ["http:", "https:"].includes(url.protocol)) {
      external.push(url.origin + url.pathname);
      await route.abort();
    } else await route.continue();
  });
  page = await context.newPage();
});
test.afterAll(async () => {
  try {
    await context?.close();
    if (application) {
      expect(application.blockedRequests()).toEqual([]);
      expect(application.fixture.unexpected).toEqual([]);
      expect(external).toEqual([]);
    }
  } finally {
    await application?.close();
  }
});

test("a held scan does not block the dashboard or poison another page after leaving the library", async () => {
  await login();
  await expect
    .poll(async () => {
      const response = await context.request.get(`${application.baseURL}/api/library/roots`);
      return (await response.json()).roots[0]?.lastScanStatus;
    })
    .toBe("completed");
  await navigate("媒体库");
  await expect(page.getByRole("button", { name: "查看 隔离测试电影", exact: true })).toBeVisible();
  const gate = application.fixture.pause("/Items");
  try {
    await page.getByRole("button", { name: "立即扫描", exact: true }).click();
    await gate.entered;
    await navigate("数据总览");
    const dashboard = await context.request.get(`${application.baseURL}/api/dashboard`, { timeout: 5_000 });
    expect(dashboard.status()).toBe(200);
    expect((await dashboard.json()).summary.library).toMatchObject({ roots: 1, items: 1 });
    await expect(page.getByRole("heading", { name: "数据总览", exact: true })).toBeVisible();
    await navigate("系统设置");
    await expect(page.getByRole("heading", { name: "并发超限升级", exact: true })).toBeVisible();
  } finally {
    gate.release();
  }
  await expect
    .poll(async () => {
      const response = await context.request.get(`${application.baseURL}/api/library/roots`);
      return (await response.json()).roots[0]?.lastScanStatus;
    })
    .toBe("completed");
  await expect(page.getByRole("heading", { name: "系统设置", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "隔离测试电影库" })).toHaveCount(0);
  await navigate("媒体库");
  await expect(page.getByRole("button", { name: "查看 隔离测试电影", exact: true })).toBeVisible();
});

test("logout wins over an in-flight account read and a new login remains usable", async () => {
  const gate = application.fixture.pause("/Users");
  try {
    await navigate("会员与运营");
    await gate.entered;
    const loggedOut = page.waitForResponse((response) => response.url().endsWith("/api/auth/logout"));
    await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "退出登录" }).click();
    expect((await loggedOut).status()).toBe(204);
    await expect(page.getByLabel("管理员口令")).toBeVisible();
  } finally {
    gate.release();
  }
  expect((await context.request.get(`${application.baseURL}/api/auth/session`)).status()).toBe(401);
  await expect(page.locator(".app-shell")).toHaveCount(0);
  await login();
  expect((await context.request.get(`${application.baseURL}/api/auth/session`)).status()).toBe(204);
  await navigate("会员与运营");
  await expect(page.getByRole("heading", { name: "会员与运营", exact: true })).toBeVisible();
  expect((await context.request.get(`${application.baseURL}/api/emby/users`)).status()).toBe(200);
});

test("mobile navigation reaches the same live settings and member APIs", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login();
  await page.getByRole("button", { name: "更多菜单" }).click();
  await page.getByRole("dialog", { name: "更多功能" }).getByRole("button", { name: "系统设置", exact: true }).click();
  await expect(page.getByRole("heading", { name: "系统设置", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "更多菜单" }).click();
  await page.getByRole("dialog", { name: "更多功能" }).getByRole("button", { name: "会员与运营", exact: true }).click();
  await expect(page.getByRole("heading", { name: "会员与运营", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "账号与运营分区" }).getByRole("button", { name: "使用记录" }).click();
  expect((await context.request.get(`${application.baseURL}/api/member-usage/overview?days=7`)).status()).toBe(200);
});
