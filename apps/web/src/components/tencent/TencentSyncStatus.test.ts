import { render, screen } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import type { TencentAnimeSyncStatus } from "@emby-task-center/contracts/tencent-anime";
import TencentSyncStatus from "./TencentSyncStatus.vue";
const sync: TencentAnimeSyncStatus = {
  phase: "details",
  startedAt: "2026-11-29T08:00:00Z",
  finishedAt: null,
  processed: 4,
  total: 24,
  failed: 1,
  currentTitle: "测试动漫",
  interrupted: false,
};
describe("Tencent sync progress", () => {
  it("shows actual batch progress and failures", () => {
    render(TencentSyncStatus, { props: { sync, syncing: true } });
    expect(screen.getByRole("status")).toHaveTextContent("已处理 4 / 24 · 失败 1");
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "4");
    expect(screen.getByText(/当前作品：测试动漫/)).toBeInTheDocument();
  });
  it("shows an interrupted state without a misleading finished progress bar", () => {
    render(TencentSyncStatus, { props: { sync: { ...sync, phase: "idle", interrupted: true }, syncing: false } });
    expect(screen.getByText(/上次同步被中断/)).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });
});
