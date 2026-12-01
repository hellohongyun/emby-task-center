import { describe, expect, it, vi } from "vitest";
import { scopeVarietyYear } from "./variety-scope";
import { createTencentSource } from "./source";

const cid = "mzc0020090vsvgs",
  now = () => Date.parse("2025-12-31T16:30:00Z");
function year(year: number, selected = false) {
  return {
    type: "pc_web_episode_list",
    params: {
      "card_render@item_type": "28",
      title: String(year),
      selected: selected ? "1" : "0",
      page_type: "detail_operation",
      page_id: "vsite_episode_list",
      page_context: `cid=${cid}&year=${year}`,
    },
  };
}
const directory = (selected: number, years = [2025, 2026]) => ({
  type: "pc_web_episode_list",
  params: { is_all_data: "true", has_next: "false", tabs: "" },
  children_list: { list: { cards: years.map((y) => year(y, y === selected)) } },
});

describe("explicit current broadcast year scope", () => {
  it("uses the Asia/Shanghai calendar year and follows only the real current-year navigation", async () => {
    const read = vi.fn().mockResolvedValue([directory(2026)]);
    const result = await scopeVarietyYear(directory(2025), cid, read, now);
    expect(result.scope).toEqual({ year: 2026, label: "2026年度已上线正片" });
    expect(read).toHaveBeenCalledWith(cid, `cid=${cid}&year=2026`, undefined);
    expect(result.warning).toBeUndefined();
  });
  it("never substitutes an old year when the official navigation has no current-year section", async () => {
    const read = vi.fn();
    const result = await scopeVarietyYear(directory(2025, [2025]), cid, read, now);
    expect(result.warning).toContain("未提供2026年度");
    expect(read).not.toHaveBeenCalled();
  });
  it("rejects silently returned previous-year data and out-of-scope pagination", async () => {
    const read = vi.fn().mockResolvedValue([directory(2025)]);
    await expect(scopeVarietyYear(directory(2025), cid, read, now)).rejects.toThrow("不同年度");
    const current = await scopeVarietyYear(directory(2026), cid, read, now);
    await expect(current.fetchPage(cid, `cid=${cid}&year=2025`)).rejects.toThrow("超出当前年度");
  });
  it("preserves an ordinary seasonal directory without adding an invented year scope", async () => {
    const first = { type: "pc_web_episode_list", params: {}, children_list: {} },
      read = vi.fn();
    expect((await scopeVarietyYear(first, cid, read, now)).scope).toBeUndefined();
  });
  it("keeps the source's original release year while publishing only confirmed current-year content", async () => {
    const card = directory(2026);
    const video = {
      type: "pc_web_episode_list",
      params: { cid, vid: "v4103abc001", title: "第149期：本年正片", is_trailer: "0", duration: "3600" },
    };
    const frame = {
      ret: 0,
      data: {
        CardList: [
          {
            type: "pc_introduction",
            children_list: {
              list: { cards: [{ params: { type: "10", "report.cid": cid, title: "多年节目", year: "2010" } }] },
            },
          },
          { ...card, children_list: { list: { cards: [...card.children_list.list.cards, video] } } },
        ],
      },
    };
    const source = createTencentSource({
      now,
      fetch: vi.fn<typeof fetch>().mockImplementation(async () => Response.json(frame)),
    });
    const work = await source.fetchWork(cid, undefined, "variety");
    expect(work).toMatchObject({ year: 2010, directoryScope: { year: 2026 }, episodesComplete: true });
    expect(work.episodes[0]).toMatchObject({ number: 149, period: { issue: 149 } });
  });
});
