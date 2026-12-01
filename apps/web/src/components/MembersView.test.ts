import { fireEvent, render, screen, waitFor, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { provideAccessMode } from "../composables/useAccessMode";
import MembersView from "./MembersView.vue";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("MembersView", () => {
  it("previews and imports a QQ-named Emby administrator profile separately from portal access", async () => {
    const qqNumber = "123456789";
    const email = "123456789@qq.com";
    const embyUserId = "emby-1";
    const avatarUrl = "https://q1.qlogo.cn/g?b=qq&nk=123456789&s=100";
    let imported = false;
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      switch (String(input)) {
        case "/api/access-mode":
          return json(200, { mode: "user", embySyncReady: false });
        case "/api/access-mode/emby-preview":
          return json(200, { eligible: [{ email, embyUserId }], excluded: [], previewToken: "preview-1" });
        case "/api/submission-users/sync-emby":
          imported = true;
          return json(200, { linked: [{ email }], adopted: [], skipped: [] });
        case "/api/submission-users":
          return json(200, {
            users: imported
              ? [
                  {
                    id: 1,
                    email,
                    embyUserId,
                    portalEnabled: false,
                    portalAccessReason: "withheld",
                    profile: { qqNumber, avatarUrl },
                  },
                ]
              : [],
          });
        case "/api/emby/users":
          return json(200, {
            users: [{ id: embyUserId, name: qqNumber, isAdmin: true, playbackEnabled: true, activeSessions: 0 }],
          });
        case "/api/emby/sessions":
          return json(200, { sessions: [] });
        default:
          return json(404, {});
      }
    });
    vi.stubGlobal("fetch", fetchMock);
    const requireAuth = vi.fn();
    const view = render(
      defineComponent({
        setup() {
          const access = provideAccessMode(requireAuth);
          void access.load();
          return () => h(MembersView, { requireAuth });
        },
      }),
    );
    try {
      expect(await screen.findByRole("heading", { name: "用户" })).toBeInTheDocument();
      expect(await screen.findByText("等待管理员确认同步来源和名单")).toBeInTheDocument();
      expect(screen.queryByText("Emby 管理员账号，不参与自动绑定")).not.toBeInTheDocument();
      expect(screen.queryByRole("columnheader", { name: "实际到期" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "过期自动删除" })).not.toBeInTheDocument();
      await fireEvent.click(screen.getByRole("button", { name: "同步 Emby 账号" }));
      expect(await screen.findByRole("heading", { name: "预览 Emby 用户同步" })).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalledWith("/api/submission-users/sync-emby", expect.anything());
      await fireEvent.click(screen.getByRole("button", { name: "确认导入" }));
      expect(await screen.findByText("同步完成，共新绑定 1 个。")).toBeInTheDocument();
      const row = within(await screen.findByRole("row", { name: /123456789@qq\.com/ }));
      expect(row.getByText("QQ 123456789")).toBeInTheDocument();
      expect(row.getByText("未授权")).toBeInTheDocument();
      expect(row.getByRole("button", { name: "允许门户访问" })).toBeInTheDocument();
      expect(row.getByText("QQ 123456789").parentElement?.querySelector("img")).toHaveAttribute("src", avatarUrl);
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/submission-users/sync-emby",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ previewToken: "preview-1" }) }),
      );
    } finally {
      view.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("searches member profiles and replaces an existing Emby avatar only by explicit action", async () => {
    const profile = {
      qqNumber: "00123456",
      joinSource: "影视群",
      avatarUrl: "https://q1.qlogo.cn/g?b=qq&nk=00123456&s=100",
      avatarSyncStatus: "preserved",
    };
    const request = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === "/api/submission-users")
        return json(200, {
          users: [
            { id: 1, email: "member@example.com", status: "active", profile },
            { id: 2, email: "other@example.com", status: "active" },
          ],
        });
      if (url === "/api/emby/users") return json(200, { users: [] });
      if (url === "/api/emby/sessions") return json(200, { sessions: [] });
      if (url === "/api/submission-users/1/profile/avatar")
        return json(200, { profile: { ...profile, avatarSyncStatus: "synced" } });
      return json(404, {});
    });
    vi.stubGlobal("fetch", request);
    const view = render(MembersView, { props: { requireAuth: vi.fn() } });
    try {
      await screen.findByText("other@example.com");
      const search = screen.getByRole("searchbox", { name: "搜索会员" });
      await fireEvent.update(search, "00123456");
      expect(screen.queryByText("other@example.com")).toBeNull();
      expect(screen.getByRole("button", { name: "复制 QQ 号" })).toBeInTheDocument();
      await fireEvent.update(search, "影视群");
      await fireEvent.click(screen.getByRole("button", { name: "会员资料" }));
      const detail = within(screen.getByRole("dialog", { name: "会员资料" }));
      expect(detail.getByLabelText("联系 QQ")).toHaveValue("00123456");
      expect(detail.getByLabelText("入会来源（选填）")).toHaveValue("影视群");
      expect(detail.getByText("已保留现有的 Emby 自定义头像。")).toBeInTheDocument();

      const replace = detail.getByRole("button", { name: "用 QQ 头像替换" });
      await fireEvent.update(detail.getByLabelText("联系 QQ"), "00987654");
      expect(replace).toBeDisabled();
      await fireEvent.update(detail.getByLabelText("联系 QQ"), "00123456");
      await fireEvent.click(replace);
      expect(await detail.findByText("头像已同步到 Emby。")).toBeInTheDocument();
      expect(request).toHaveBeenCalledWith(
        "/api/submission-users/1/profile/avatar",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ replace: true }) }),
      );
      await fireEvent.click(detail.getByRole("button", { name: "立即刷新 QQ 头像" }));
      await waitFor(() =>
        expect(request).toHaveBeenCalledWith(
          "/api/submission-users/1/profile/avatar",
          expect.objectContaining({ method: "POST", body: JSON.stringify({ replace: false }) }),
        ),
      );
    } finally {
      view.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("shows pending time and following memberships, and refreshes the cap without discarding the settings draft", async () => {
    const user = { status: "active", enabled: true, subscriptionExpiresAt: "2028-08-31T15:59:59.999Z" };
    let cap = { date: "2028-08-31", expiresAt: user.subscriptionExpiresAt };
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input) => {
        const url = String(input);
        if (url === "/api/submission-users")
          return json(200, {
            users: [
              { ...user, id: 1, email: "following@example.com", followsDriveExpiry: true, deferredMembershipMs: 0 },
              {
                ...user,
                id: 2,
                email: "pending@example.com",
                followsDriveExpiry: false,
                deferredMembershipMs: 3 * 86_400_000 + 2 * 3_600_000,
              },
            ],
          });
        if (url === "/api/membership-drive-expiry") return json(200, { limit: cap });
        if (url === "/api/emby/users") return json(200, { users: [] });
        if (url === "/api/emby/sessions") return json(200, { sessions: [] });
        return json(404, {});
      }),
    );
    const view = render(MembersView, { props: { requireAuth: vi.fn() } });
    try {
      const following = within(await screen.findByRole("row", { name: /following@example.com/ }));
      expect(following.getByText("长期跟随网盘")).toBeInTheDocument();
      expect(following.getByRole("button", { name: "续期" })).toBeDisabled();
      const pending = within(screen.getByRole("row", { name: /pending@example.com/ }));
      expect(pending.getByText("待激活 3 天 2 小时")).toBeInTheDocument();
      expect(pending.getByRole("button", { name: "续期" })).toBeEnabled();
      await screen.findByText(/当前上限 2028-08-31/);
      await fireEvent.update(screen.getByLabelText("网盘到期日"), "2029-01-01");
      cap = { date: "2028-09-15", expiresAt: "2028-09-15T15:59:59.999Z" };
      await fireEvent.click(screen.getByRole("button", { name: "刷新" }));
      await screen.findByText(/当前上限 2028-09-15/);
      expect(screen.getByLabelText("网盘到期日")).toHaveValue("2029-01-01");
      const refreshed = within(await screen.findByRole("row", { name: /pending@example.com/ }));
      await fireEvent.click(refreshed.getByRole("button", { name: "续期" }));
      expect(within(screen.getByRole("dialog")).getByText("续期后：").textContent).toContain("2028-09-15 当天结束");
    } finally {
      view.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("renders a unified row joining the member with its Emby account and online sessions", async () => {
    const member = {
      id: 1,
      email: "member@example.com",
      enabled: true,
      subscriptionExpiresAt: null,
      embyUsername: "member",
      embyUserId: null,
      embyMaxStreams: null,
      note: null,
      status: "active",
      createdAt: "2026-08-01T00:00:00Z",
      updatedAt: "2026-08-01T00:00:00Z",
    };
    const embyUser = {
      id: "e1",
      name: "member",
      isAdmin: false,
      isHidden: false,
      isDisabled: false,
      playbackEnabled: true,
      enabledDevices: null,
      maxStreamingBitrate: null,
      lastLoginDate: null,
      lastActivityDate: "2026-08-01T00:00:00Z",
      activeSessions: 2,
    };

    const fetchMock = vi.fn().mockImplementation(async (url: string | URL | Request, _init?: RequestInit) => {
      const u = String(url instanceof Request ? url.url : url);
      if (u.includes("/api/submission-users")) return json(200, { users: [member] });
      if (u.includes("/api/emby/users")) return json(200, { users: [embyUser] });
      if (u.includes("/api/emby/sessions")) return json(200, { sessions: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(MembersView, { props: { requireAuth: vi.fn() } });

    await waitFor(() => expect(screen.getByText("member@example.com")).toBeInTheDocument());
    expect(screen.getByText("member")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    // 投稿审批队列已随投稿功能整体删除
    expect(screen.queryByText(/投稿请求/)).toBeNull();
    // 移除会员 = 会员行 + 它的 Emby 号（一个动作）：行上只有一个移除入口，不再单列一个「删除」
    expect(screen.getByRole("button", { name: "移除会员" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "删除" })).toBeNull();

    unmount();
    vi.unstubAllGlobals();
  });

  it("binds orphan Emby accounts on demand and explains which ones are skipped", async () => {
    const adminOrphan = {
      id: "e1",
      name: "sample-member",
      isAdmin: true,
      isHidden: false,
      isDisabled: false,
      playbackEnabled: true,
      enabledDevices: null,
      maxStreamingBitrate: null,
      lastLoginDate: null,
      lastActivityDate: null,
      activeSessions: 0,
    };
    const namedOrphan = { ...adminOrphan, id: "e2", name: "viewer@example.com", isAdmin: false };
    const fetchMock = vi.fn().mockImplementation(async (url: string | URL | Request) => {
      const u = String(url instanceof Request ? url.url : url);
      // 注意顺序：/api/submission-users/sync-emby 也包含 /api/submission-users
      if (u.includes("/sync-emby")) {
        return json(200, {
          linked: [{ email: "viewer@example.com", embyUserId: "e2", expiresAt: "2026-09-28T00:00:00.000Z" }],
          adopted: [{ email: "friend@example.com", embyUserId: "e3" }],
          skipped: [{ name: "sample-member", reason: "administrator" }],
        });
      }
      if (u.includes("/api/submission-users")) return json(200, { users: [] });
      if (u.includes("/api/emby/users")) return json(200, { users: [adminOrphan, namedOrphan] });
      if (u.includes("/api/emby/sessions")) return json(200, { sessions: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(MembersView, { props: { requireAuth: vi.fn() } });

    // 未绑定的账号要说明为什么没绑，而不是只丢一行「仅 Emby 账号」
    await waitFor(() => expect(screen.getByText("Emby 管理员账号，不参与自动绑定")).toBeInTheDocument());
    expect(screen.getByText("等待自动同步（每 10 分钟一轮，也可点上方「同步 Emby 账号」）")).toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: /同步 Emby 账号/ }));

    await waitFor(() => expect(screen.getByText(/新绑定 1 个/)).toBeInTheDocument());
    const syncCall = fetchMock.mock.calls.find((call) => String(call[0]).includes("/sync-emby"));
    expect(syncCall, "应调用 POST /api/submission-users/sync-emby").toBeTruthy();
    expect((syncCall?.[1] as RequestInit | undefined)?.method).toBe("POST");

    unmount();
    vi.unstubAllGlobals();
  });

  it("keeps a standalone delete for Emby accounts that have no member row", async () => {
    // 会员行已经不在了（或手工建的号）时，孤儿 Emby 账号仍要能单独删掉
    const orphan = {
      id: "e9",
      name: "orphan",
      isAdmin: false,
      isHidden: false,
      isDisabled: false,
      playbackEnabled: true,
      enabledDevices: null,
      maxStreamingBitrate: null,
      lastLoginDate: null,
      lastActivityDate: null,
      activeSessions: 0,
    };
    const fetchMock = vi.fn().mockImplementation(async (url: string | URL | Request) => {
      const u = String(url instanceof Request ? url.url : url);
      if (u.includes("/api/submission-users")) return json(200, { users: [] });
      if (u.includes("/api/emby/users")) return json(200, { users: [orphan] });
      if (u.includes("/api/emby/sessions")) return json(200, { sessions: [] });
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(MembersView, { props: { requireAuth: vi.fn() } });

    await waitFor(() => expect(screen.getByText("orphan")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "移除会员" })).toBeNull();
    expect(screen.getByRole("button", { name: "删除" })).toBeInTheDocument();

    unmount();
    vi.unstubAllGlobals();
  });
});
