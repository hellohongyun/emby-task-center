import { fireEvent, render, screen } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import MobileNav from "./MobileNav.vue";

describe("MobileNav", () => {
  it("routes to the dashboard and library", async () => {
    const view = render(MobileNav);
    await fireEvent.click(screen.getByRole("button", { name: "总览", hidden: true }));
    await fireEvent.click(screen.getByRole("button", { name: "媒体库", hidden: true }));
    expect(view.emitted().view).toEqual([["home"], ["library"]]);
    expect(screen.queryByRole("button", { name: "任务", hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "缺集", hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "发布任务", hidden: true })).not.toBeInTheDocument();
  });

  it("opens the more menu and routes every desktop view", async () => {
    const view = render(MobileNav);
    await fireEvent.click(screen.getByRole("button", { name: "更多菜单", hidden: true }));
    expect(screen.queryByRole("button", { name: "腾讯视频", hidden: true })).not.toBeInTheDocument();

    for (const [name, key] of [
      ["虚拟库与市场", "virtualLibraries"],
      ["追更", "follow"],
      ["系统状态", "system"],
      ["系统设置", "config"],
    ] as const) {
      await fireEvent.click(screen.getByRole("button", { name, hidden: true }));
      expect(view.emitted().view?.slice(-1)[0]).toEqual([key]);
      await fireEvent.click(screen.getByRole("button", { name: "更多菜单", hidden: true }));
    }
  });

  it("closes the more menu after routing and emits logout", async () => {
    const view = render(MobileNav, { props: { view: "config" } });
    await fireEvent.click(screen.getByRole("button", { name: "更多菜单", hidden: true }));
    await fireEvent.click(screen.getByRole("button", { name: "系统状态", hidden: true }));

    expect(view.emitted().view?.slice(-1)[0]).toEqual(["system"]);
    expect(screen.queryByRole("button", { name: "LitePan 队列", hidden: true })).not.toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: "更多菜单", hidden: true }));
    await fireEvent.click(screen.getByRole("button", { name: "退出登录", hidden: true }));
    expect(view.emitted().logout).toHaveLength(1);
  });
});
