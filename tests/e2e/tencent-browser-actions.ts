import type { Locator } from "@playwright/test";

export async function openTencentDiagnostics(card: Locator) {
  const summary = card.locator("summary").filter({ hasText: "高级诊断与纠正" });
  if ((await summary.locator("..").getAttribute("open")) === null) await summary.click();
}
