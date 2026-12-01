import { fireEvent, render, screen } from "@testing-library/vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App.vue";
import { createAppRouter } from "./router";

/**
 * P4：App 现在通过路由决定渲染哪个外壳（公开门户 / 管理外壳），
 * 测试必须装同一套路由，并等路由解析完初始位置再断言——否则首帧还是公开门户。
 */
async function renderApp(path = "/login") {
  const router = createAppRouter();
  await router.push(path);
  await router.isReady();
  return render(App, { global: { plugins: [router] } });
}

beforeEach(() => {
  // 管理后台位于 /login；视图由 URL 决定（/login 本体 = 默认视图 home）。
  window.history.pushState({}, "", "/login");
});

afterEach(() => vi.unstubAllGlobals());

describe("App service state", () => {
  it("retries the independent admin session check before showing management views", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === "/api/auth/session") return new Response(null, { status: 204 });
      if (url === "/api/access-mode") return Response.json({ mode: "member" });
      return Response.json({});
    });
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchImpl);
    await renderApp();

    expect(await screen.findByText("无法验证管理员会话，请重试。")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "主导航" })).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "重新连接" }));
    expect(await screen.findByRole("heading", { name: "数据总览" })).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      "/api/auth/session",
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("routes an explicit view URL directly to that view", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === "/api/auth/session") return new Response(null, { status: 204 });
      if (url === "/api/access-mode") return Response.json({ mode: "member" });
      if (url === "/api/system/status") return Response.json({ rootCount: 3, serverTimezone: "Asia/Shanghai" });
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchImpl);
    await renderApp("/login/system");

    expect(await screen.findByRole("heading", { name: "系统状态" })).toBeInTheDocument();
    expect(await screen.findByText("Asia/Shanghai")).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledWith("/api/system/status", expect.objectContaining({ credentials: "include" }));
  });
});

describe("App auth gate", () => {
  it("shows a session-checking screen instead of flashing the app shell", async () => {
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));

    await renderApp();

    expect(screen.getByText("正在验证会话…")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "主导航" })).not.toBeInTheDocument();
  });

  it("shows the login gate instead of the app shell when the session is invalid", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })),
    );

    await renderApp();

    expect(await screen.findByLabelText("管理员口令")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "主导航" })).not.toBeInTheDocument();
  });

  it("shows the lock screen with countdown when the server reports a lockout", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }))
        .mockResolvedValueOnce(Response.json({ locked: true, retryAfterSeconds: 60 })),
    );

    await renderApp();

    expect(await screen.findByText("尝试次数过多")).toBeInTheDocument();
    expect(screen.queryByLabelText("管理员口令")).not.toBeInTheDocument();
  });

  it("renders the public portal for non-admin paths", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 })));

    await renderApp("/");

    expect(await screen.findByText("会员邮箱")).toBeInTheDocument();
    expect(screen.queryByLabelText("管理员口令")).not.toBeInTheDocument();
  });
});
