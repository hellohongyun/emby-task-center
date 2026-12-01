import { fireEvent, render, screen } from "@testing-library/vue";
import { defineComponent, h } from "vue";
import { expect, it, vi } from "vitest";
import { provideAccessMode } from "../composables/useAccessMode";
import AccessModePanel from "./AccessModePanel.vue";

it("previews an access-mode switch and confirms only after an explicit action", async () => {
  const requests = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const responses: Record<string, unknown> = {
      "/api/access-mode": { mode: "member", embySyncReady: false },
      "/api/access-mode/preview?mode=user": {
        mode: "member",
        targetMode: "user",
        previewToken: "review-1",
        eligible: [],
        excluded: [{ email: "former@example.com", reason: "membership_expired" }],
        affected: [{ email: "viewer@example.com", reason: "owned_stream_limit", streamLimit: 2 }],
      },
    };
    const body =
      url === "/api/access-mode" && init?.method === "PUT"
        ? { mode: "user", embySyncReady: false, limitResults: [{ email: "viewer@example.com", result: "cleared" }] }
        : responses[url];
    return new Response(JSON.stringify(body), {
      status: body ? 200 : 404,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", requests);
  const view = render(
    defineComponent({
      setup() {
        const access = provideAccessMode(vi.fn());
        void access.load();
        return () => h(AccessModePanel);
      },
    }),
    { global: { stubs: { RouterLink: true } } },
  );
  try {
    await fireEvent.click(await screen.findByRole("button", { name: "预览切换到用户模式" }));
    expect(await screen.findByText(/former@example.com/)).toBeInTheDocument();
    expect(requests).not.toHaveBeenCalledWith("/api/access-mode", expect.objectContaining({ method: "PUT" }));
    await fireEvent.click(screen.getByRole("checkbox", { name: /清除可确认由本项目设置/ }));
    await fireEvent.click(screen.getByRole("button", { name: "确认切换" }));
    expect(await screen.findByRole("button", { name: "预览切换到会员模式" })).toBeInTheDocument();
    expect(screen.getByText("viewer@example.com · 已清除")).toBeInTheDocument();
    expect(requests).toHaveBeenCalledWith(
      "/api/access-mode",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ mode: "user", previewToken: "review-1", clearEmbyLimits: true }),
      }),
    );
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
  }
});
