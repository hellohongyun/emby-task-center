import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { orderMembers, orderViews, seedLibraryOrderMembers, startLibraryOrderUpstreams } from "./library-order-fixture";
import { freePort, startIsolatedServer } from "./real-server";

const templateEndpoint = "/api/virtual-library-market/order";
const portalEndpoint = "/api/public/virtual-library-order";
const proxySettings = "/api/virtual-libraries/proxy";
const { movies, series, injected, hidden } = orderViews;
const [existing, newcomer] = orderMembers;

async function readOrder(api: APIRequestContext, endpoint: string) {
  const response = await api.get(endpoint);
  expect(response.status()).toBe(200);
  return response.json() as Promise<{ order: string[]; hasPersonalOrder: boolean }>;
}

async function readViews(api: APIRequestContext, base: string, member: (typeof orderMembers)[number], query = "") {
  const response = await api.get(base + "/emby/Users/" + member.id + "/Views" + query, {
    headers: { "X-Emby-Token": member.id + "-token" },
  });
  expect(response.status()).toBe(200);
  const result = (await response.json()) as { Items: Array<{ Id: string }>; TotalRecordCount: number };
  return { order: result.Items.map(({ Id }) => Id), total: result.TotalRecordCount };
}

async function openPortalOrder(page: Page) {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "移动端导航" });
  await expect(nav).toBeVisible();
  const notice = page.getByRole("checkbox", { name: /14 天免打扰/ });
  if (await notice.isVisible()) {
    await notice.check();
    await page.getByRole("button", { name: "我知道了", exact: true }).click();
  }
  await nav.getByRole("button", { name: "虚拟库", exact: true }).click();
  await page.getByRole("button", { name: "我的媒体库顺序", exact: true }).click();
}

const rowNames = (page: Page) => page.getByRole("list", { name: "媒体库显示顺序" }).locator(".vm-order-name strong");
const moveToTop = (page: Page, name: string) => page.getByRole("button", { name: "置顶 " + name, exact: true }).click();
const save = (page: Page) => page.getByRole("button", { name: "保存顺序", exact: true }).click();

async function isolatedContext(browser: Browser, baseURL: string, external: string[], mobile = false) {
  const context = await browser.newContext({
    baseURL,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL || !["http:", "https:"].includes(url.protocol)) return route.continue();
    external.push(url.origin + url.pathname);
    return route.abort();
  });
  return context;
}

test("default library order applies to new users and preserves saved personal order", async ({ browser }) => {
  test.setTimeout(75_000);
  const upstreams = startLibraryOrderUpstreams();
  const ttd = await upstreams.open(true);
  try {
    const app = await startIsolatedServer({
      startUpstream: () => upstreams.open(false),
      seedDatabase: seedLibraryOrderMembers,
      additionalUpstreams: [ttd.baseURL],
    });
    try {
      const external: string[] = [];
      const admin = await isolatedContext(browser, app.baseURL, external);
      const member = await isolatedContext(browser, app.baseURL, external, true);
      const newMember = await isolatedContext(browser, app.baseURL, external);
      try {
        const port = await freePort();
        const proxy = "http://127.0.0.1:" + port;
        const settings = { enabled: true, upstream: ttd.baseURL, port };
        const adminPage = await admin.newPage();
        await adminPage.goto("/login/library-order");
        await adminPage.getByLabel("管理员账号").fill("admin");
        await adminPage.getByLabel("管理员口令").fill("admin123");
        await adminPage.getByRole("button", { name: "进入管理后台" }).click();
        await expect(adminPage.getByRole("heading", { name: "默认媒体库顺序", exact: true })).toBeVisible();
        expect(await (await admin.request.put(proxySettings, { data: settings })).json()).toMatchObject({
          status: { running: true, port },
        });

        const binding = adminPage.getByRole("region", { name: "管理员播放器账号" });
        await binding.getByRole("button", { name: "绑定账号", exact: true }).click();
        await binding.getByLabel("用于播放器的 Emby 账号").selectOption("order-admin");
        await binding.getByRole("button", { name: "保存播放器账号", exact: true }).click();
        await expect(rowNames(adminPage)).toHaveText([injected.Name, movies.Name, series.Name]);
        const initial = [injected.Id, movies.Id, series.Id];
        expect((await readOrder(admin.request, templateEndpoint)).order).toEqual(initial);

        await moveToTop(adminPage, series.Name);
        await expect(rowNames(adminPage)).toHaveText([series.Name, injected.Name, movies.Name]);
        expect((await readOrder(admin.request, templateEndpoint)).order).toEqual(initial);
        await save(adminPage);
        await expect(
          adminPage.getByRole("region", { name: "默认媒体库顺序", exact: true }).getByRole("status"),
        ).toContainText("默认模板已保存");
        const first = [series.Id, injected.Id, movies.Id];
        expect((await readOrder(admin.request, templateEndpoint)).order).toEqual(first);

        async function login(api: APIRequestContext, account: (typeof orderMembers)[number]) {
          expect(
            (
              await api.post("/api/public/subscriptions/login", { data: { email: account.email, code: "314159" } })
            ).status(),
          ).toBe(200);
          const login = await api.post(proxy + "/emby/Users/AuthenticateByName", {
            data: { Username: account.name, Pw: "order-fixture-password" },
          });
          expect(login.status()).toBe(200);
          expect(await login.json()).toMatchObject({ User: { Id: account.id }, AccessToken: account.id + "-token" });
        }

        await login(member.request, existing);
        const memberPage = await member.newPage();
        await openPortalOrder(memberPage);
        await expect(rowNames(memberPage)).toHaveText([series.Name, injected.Name, movies.Name]);
        expect(await readOrder(member.request, portalEndpoint)).toMatchObject({
          order: first,
          hasPersonalOrder: false,
        });
        expect((await readViews(member.request, proxy, existing)).order).toEqual(first);

        await moveToTop(memberPage, movies.Name);
        await save(memberPage);
        await expect(memberPage.getByRole("status")).toContainText("个人顺序已保存");
        const personal = [movies.Id, series.Id, injected.Id];
        expect(await readOrder(member.request, portalEndpoint)).toMatchObject({
          order: personal,
          hasPersonalOrder: true,
        });

        await moveToTop(adminPage, injected.Name);
        upstreams.setTgtoDriveFailure(true);
        try {
          await save(adminPage);
          await expect(
            adminPage.getByRole("region", { name: "默认媒体库顺序", exact: true }).getByRole("alert"),
          ).toBeVisible();
          await expect(rowNames(adminPage)).toHaveText([injected.Name, series.Name, movies.Name]);
        } finally {
          upstreams.setTgtoDriveFailure(false);
        }
        expect((await readOrder(admin.request, templateEndpoint)).order).toEqual(first);
        await save(adminPage);
        const updated = [injected.Id, series.Id, movies.Id];
        await expect.poll(async () => (await readOrder(admin.request, templateEndpoint)).order).toEqual(updated);

        await login(newMember.request, newcomer);
        expect(upstreams.preferences.get(newcomer.id)?.OrderedViews).toEqual([movies.Guid, series.Guid, hidden.Guid]);
        expect(await readOrder(newMember.request, portalEndpoint)).toMatchObject({
          order: updated,
          hasPersonalOrder: false,
        });
        expect((await readViews(newMember.request, proxy, newcomer)).order).toEqual(updated);
        expect((await readViews(newMember.request, app.fixture.baseURL, newcomer)).order).toEqual([
          movies.Id,
          series.Id,
        ]);
        expect((await readViews(newMember.request, ttd.baseURL, newcomer)).order).toEqual(initial);
        expect((await readViews(member.request, proxy, existing)).order).toEqual(personal);
        expect(await readViews(member.request, proxy, existing, "?StartIndex=1&Limit=1")).toEqual({
          order: [series.Id],
          total: 3,
        });
        expect((await member.request.get(proxy + "/emby/Users/order-member/Views")).status()).toBe(401);

        await app.restart();
        await expect
          .poll(async () => (await (await admin.request.get(proxySettings)).json()).status)
          .toMatchObject({
            running: true,
            port,
          });
        expect((await readOrder(admin.request, templateEndpoint)).order).toEqual(updated);
        expect((await readViews(newMember.request, proxy, newcomer)).order).toEqual(updated);
        expect((await readViews(member.request, proxy, existing)).order).toEqual(personal);

        await openPortalOrder(memberPage);
        await expect(rowNames(memberPage)).toHaveText([movies.Name, series.Name, injected.Name]);
        expect(await memberPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        await memberPage.getByRole("button", { name: "恢复默认", exact: true }).click();
        await expect(memberPage.getByRole("status")).toContainText("已恢复默认");
        await expect(rowNames(memberPage)).toHaveText([injected.Name, series.Name, movies.Name]);
        expect(await readOrder(member.request, portalEndpoint)).toMatchObject({
          order: updated,
          hasPersonalOrder: false,
        });
        expect((await readViews(member.request, proxy, existing)).order).toEqual(updated);

        expect(upstreams.writes).toEqual([]);
        expect(app.blockedRequests()).toEqual([]);
        expect(external).toEqual([]);
      } finally {
        await Promise.all([admin.close(), member.close(), newMember.close()]);
      }
    } finally {
      await app.close();
    }
  } finally {
    await ttd.close();
  }
});
