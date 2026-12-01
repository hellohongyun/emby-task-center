import { cleanup, fireEvent, render, screen, within } from "@testing-library/vue";
import { afterEach, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { type EmbySyncStatus, type EmbySyncWarning, provideAccessMode } from "../composables/useAccessMode";
import MembersView from "./MembersView.vue";

const priorSuccess = "2026-11-25T01:02:03.000Z";
const latestAttempt = "2026-11-26T02:03:04.000Z";
const confirmedSync = "2026-11-26T03:04:05.000Z";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(warning: EmbySyncWarning) {
  let sync: EmbySyncStatus = {
    status: "confirmation_required",
    lastAttemptAt: latestAttempt,
    lastSuccessAt: priorSuccess,
    linked: 2,
    adopted: 1,
    skipped: 4,
    unavailable: 0,
    error: warning,
  };
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    switch (String(input)) {
      case "/api/access-mode":
        return Response.json({ mode: "user", embySyncReady: true, embySync: sync });
      case "/api/access-mode/emby-preview":
        return Response.json({ eligible: [], excluded: [], previewToken: "reviewed-directory", warning });
      case "/api/submission-users/sync-emby": {
        const linked = [{ email: "123456@qq.com", embyUserId: "u1" }];
        sync = {
          status: "success",
          lastAttemptAt: confirmedSync,
          lastSuccessAt: confirmedSync,
          linked: linked.length,
          adopted: 0,
          skipped: 3,
          unavailable: 7,
          error: null,
        };
        return Response.json({ linked, adopted: [], skipped: [] });
      }
      case "/api/emby/users":
      case "/api/submission-users":
        return Response.json({ users: [] });
      case "/api/emby/sessions":
        return Response.json({ sessions: [] });
      default:
        return Response.json({}, { status: 404 });
    }
  });
  vi.stubGlobal("fetch", fetchMock);
  const requireAuth = vi.fn();
  render(
    defineComponent({
      setup() {
        const access = provideAccessMode(requireAuth);
        void access.load();
        return () => h(MembersView, { requireAuth });
      },
    }),
  );
  return fetchMock;
}

it("shows sync age and counts, requires explicit confirmation for a replacement Emby server, then refreshes status", async () => {
  const fetchMock = setup("emby_server_changed");
  const panel = await screen.findByRole("region", { name: "Emby 用户同步" });
  expect(within(panel).getByText("自动同步暂停")).toBeInTheDocument();
  expect(panel.querySelector(`time[datetime="${latestAttempt}"]`)).toBeInTheDocument();
  expect(panel.querySelector(`time[datetime="${priorSuccess}"]`)).toBeInTheDocument();

  await fireEvent.click(screen.getByRole("button", { name: "同步 Emby 账号" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("同时核对 Emby 用户 ID 和原 QQ 身份");
  expect(fetchMock).not.toHaveBeenCalledWith("/api/submission-users/sync-emby", expect.anything());
  await fireEvent.click(screen.getByRole("button", { name: "确认更换服务器并同步" }));
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/submission-users/sync-emby",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ previewToken: "reviewed-directory" }) }),
  );
  expect(await within(panel).findByText("同步成功")).toBeInTheDocument();
  expect(panel.querySelectorAll(`time[datetime="${confirmedSync}"]`)).toHaveLength(2);
  expect(within(panel).getByText("不可用").nextElementSibling).toHaveTextContent("7");
});

it.each([
  ["emby_directory_empty", "Emby 返回空用户目录"],
  ["emby_server_unverified", "无法确认当前 Emby 的服务器身份"],
] as const)("blocks confirmation for %s and preserves the previous result", async (warning, text) => {
  const fetchMock = setup(warning);
  await screen.findByText("自动同步暂停");
  await fireEvent.click(screen.getByRole("button", { name: "同步 Emby 账号" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(text);
  expect(alert).toHaveTextContent("现有绑定和门户权限已保留");
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  expect(fetchMock).not.toHaveBeenCalledWith("/api/submission-users/sync-emby", expect.anything());
});
