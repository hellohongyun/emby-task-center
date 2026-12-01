import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { startRegistrationSmtpSink } from "./member-registration-smtp";
import { startIsolatedServer } from "./real-server";
import { startEmbyFixture } from "./real-upstream";

test("user mode confirms the Emby source and protects accounts during config and directory changes", async ({
  browser,
}) => {
  const smtp = await startRegistrationSmtpSink();
  let serverId = "account-fixture-original";
  const account = (Id: string, Name: string, IsAdministrator = false) => ({
    Id,
    Name,
    Policy: { IsAdministrator, IsDisabled: false },
    PrimaryImageTag: "existing-avatar",
  });
  let users = [account("viewer", "123456"), account("administrator", "234567", true)];
  const email = "234567@qq.com";
  try {
    const app = await startIsolatedServer({
      smtpPort: smtp.port,
      seedDatabase(path) {
        const database = new Database(path);
        try {
          database
            .prepare("INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)")
            .run("emby.enabled", "false", new Date().toISOString(), "system");
        } finally {
          database.close();
        }
      },
      startUpstream: () =>
        startEmbyFixture({
          handle(request, response, _url, path) {
            if (request.method !== "GET") return false;
            const body =
              path === "/System/Info"
                ? { Id: serverId }
                : path === "/Users"
                  ? users
                  : users.find(({ Id }) => path === `/Users/${Id}`);
            if (!body) return false;
            response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
            return true;
          },
        }),
    });
    try {
      const context = await browser.newContext({ baseURL: app.baseURL, viewport: { width: 390, height: 844 } });
      try {
        await context.route("**/*", (route) =>
          route
            .request()
            .url()
            .startsWith(app.baseURL + "/")
            ? route.continue()
            : route.abort(),
        );
        const page = await context.newPage();
        await page.goto("/login/config");
        await page.getByLabel("管理员账号").fill("admin");
        await page.getByLabel("管理员口令").fill("admin123");
        await page.getByRole("button", { name: "进入管理后台" }).click();
        await page.getByRole("button", { name: "预览切换到用户模式" }).click();
        await page.getByRole("button", { name: "确认切换" }).click();
        await page.getByRole("link", { name: "用户与运营" }).click();
        await expect(page.getByText("等待确认首次同步", { exact: true })).toBeVisible();
        await expect(page.getByText("自动同步已在系统设置中暂停", { exact: false })).toBeVisible();
        await page.getByRole("button", { name: "同步 Emby 账号" }).click();
        await page.getByRole("button", { name: "确认导入" }).click();
        await expect(page.getByText("同步成功", { exact: true })).toBeVisible();
        await expect(page.getByText(email, { exact: true })).toBeVisible();

        const portal = await browser.newContext({ baseURL: app.baseURL });
        try {
          expect((await portal.request.post("/api/public/subscriptions/code", { data: { email } })).status()).toBe(200);
          const code = smtp.codeFor(email);
          expect(code).toMatch(/^\d{6}$/);
          expect(
            (await portal.request.post("/api/public/subscriptions/login", { data: { email, code } })).status(),
          ).toBe(200);
          expect((await portal.request.get("/api/public/virtual-libraries")).status()).toBe(200);

          const settings = async (values: Record<string, boolean | string>) => {
            expect((await context.request.patch("/api/settings", { data: { values } })).status()).toBe(200);
          };
          const sync = async () => (await (await context.request.get("/api/access-mode")).json()).embySync;
          users.push(account("new-account", "345678"));
          await settings({ "emby.enabled": true });
          await expect.poll(async () => (await sync()).linked).toBe(1);
          users = [];
          await settings({ "emby.apiKey": "rotated-fixture-key" });
          await expect.poll(async () => (await sync()).error).toBe("emby_directory_empty");
          expect((await portal.request.get("/api/public/virtual-libraries")).status()).toBe(200);
          await page.getByRole("button", { name: "同步 Emby 账号" }).click();
          await expect(page.getByRole("button", { name: "确认导入" })).toBeDisabled();
          await page.getByRole("button", { name: "取消", exact: true }).click();

          serverId = "account-fixture-replacement";
          users = [account("viewer", "123456"), account("administrator", "456789")];
          await page.getByRole("button", { name: "同步 Emby 账号" }).click();
          await expect(page.getByText(/将有 2 个已绑定账号/)).toBeVisible();
          expect((await portal.request.get("/api/public/virtual-libraries")).status()).toBe(200);
          await page.getByRole("button", { name: "确认更换服务器并同步" }).click();
          await expect.poll(async () => (await sync()).unavailable).toBe(2);
          await expect(page.getByText("同步成功", { exact: true })).toBeVisible();
          expect((await portal.request.get("/api/public/virtual-libraries")).status()).toBe(403);
        } finally {
          await portal.close();
        }
      } finally {
        await context.close();
      }
    } finally {
      await app.close();
    }
  } finally {
    await smtp.close();
  }
});
