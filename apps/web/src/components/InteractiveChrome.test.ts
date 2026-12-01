import { SITE_BRAND_NAME } from "@emby-task-center/contracts/site-brand";
import { fireEvent, render, screen } from "@testing-library/vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import AppHeader from "./AppHeader.vue";
import MobileNav from "./MobileNav.vue";
import SidebarNav from "./SidebarNav.vue";
import { VIEW_SEGMENTS } from "../router";
describe("application chrome", () => {
  it("only exposes functional header actions", async () => {
    const view = render(AppHeader, { props: { query: "", view: "home" } });
    expect(screen.getByText(SITE_BRAND_NAME)).toBeInTheDocument();
    expect(screen.getByTitle(`${SITE_BRAND_NAME} ${__APP_VERSION__}`)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "通知" })).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "系统" }));
    expect(view.emitted().system).toHaveLength(1);
  });
  it("routes dashboard, library and system destinations", async () => {
    const view = render(SidebarNav, { props: { view: "home" } });
    expect(screen.getByText(SITE_BRAND_NAME)).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "媒体库" }));
    await fireEvent.click(screen.getByRole("button", { name: "系统状态" }));
    expect(view.emitted().view).toEqual([["library"], ["system"]]);
  });
  it("opens card keys from mobile more and keeps its destination active", async () => {
    const view = render(MobileNav, { props: { view: "home" } });
    const more = screen.getByRole("button", { name: "更多菜单", hidden: true });
    await fireEvent.click(more);
    await fireEvent.click(screen.getByRole("button", { name: "卡密", hidden: true }));
    expect(view.emitted().view).toEqual([["cardKeys"]]);
    expect(screen.queryByRole("dialog", { name: "更多功能", hidden: true })).not.toBeInTheDocument();
    expect(more).toHaveAttribute("aria-expanded", "false");

    await view.rerender({ view: "cardKeys" });
    expect(more).toHaveClass("active");
    await fireEvent.click(more);
    expect(screen.getByRole("button", { name: "卡密", hidden: true })).toHaveClass("active");
  });
  it("shows the card keys title in the mobile header", () => {
    render(AppHeader, { props: { query: "", view: "cardKeys" } });
    expect(screen.getByText("卡密")).toBeInTheDocument();
    expect(screen.queryByText(SITE_BRAND_NAME)).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox", { hidden: true })).not.toBeInTheDocument();
  });
  it("no longer offers the retired check-in destination", async () => {
    // 自动签到子系统整体删除（2026-09）：侧边栏、移动端「更多」菜单与路由段都不该再留入口。
    const sidebar = render(SidebarNav, { props: { view: "home" } });
    // 正反两面都断言：不是"什么都没渲染"才通过的。
    expect(screen.getByRole("button", { name: "数据总览" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "任务中心" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "自动签到" })).not.toBeInTheDocument();
    sidebar.unmount();

    render(MobileNav, { props: { view: "home" } });
    await fireEvent.click(screen.getByRole("button", { name: "更多菜单", hidden: true }));
    expect(screen.getByRole("button", { name: "系统状态", hidden: true })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "自动签到", hidden: true })).not.toBeInTheDocument();

    // 路由表里也不该再有这个段（类型上 AppView 已经没有 "checkin"，这里按 URL 段再兜一层）。
    expect(VIEW_SEGMENTS.map((item) => item.segment)).not.toContain("checkin");
  });

  it("keeps narrow mobile chrome within the viewport", () => {
    const header = readFileSync(resolve(process.cwd(), "src/components/AppHeader.vue"), "utf8");
    expect(header).toContain("@media (max-width: 360px)");
    expect(header).toContain("white-space: nowrap");
  });
});
