import { describe, expect, it, vi } from "vitest";
import { createTencentSource } from "./source";

const cid = "mzc00200315e0q9";
const now = Date.parse("2026-11-29T00:00:00Z");
function fixture(
  options: {
    total?: string;
    subtitle?: string;
    video?: Record<string, unknown>;
    extra?: Record<string, unknown>[];
    next?: boolean;
    upcoming?: boolean;
  } = {},
) {
  const params = {
    cid,
    vid: "s4102s8nb9y",
    title: "九劫焚天",
    c_title_output: "九劫焚天",
    is_trailer: "0",
    duration: "5942",
    publish_date: "",
    uni_imgtag: JSON.stringify({ tag_2: { text: "付费" } }),
    ...options.video,
  };
  const leaf = (value: Record<string, unknown>) => ({ type: "pc_web_episode_list", params: value });
  const cards = [
    {
      type: "pc_introduction",
      children_list: {
        0: {
          cards: [
            {
              params: {
                "report.cid": cid,
                title: "作品资料",
                type: "3",
                episode_all: options.total ?? "1",
                tag_text: options.upcoming ? "预告片" : "",
              },
            },
          ],
        },
      },
    },
    {
      type: "pc_web_episode_list",
      params: {
        tabs: "",
        is_all_data: "true",
        has_next: options.next ? "true" : "false",
        sub_title: options.subtitle ?? "全1集",
      },
      children_list: { 0: { cards: [leaf(params), ...(options.extra ?? []).map(leaf)] } },
    },
  ];
  if (options.upcoming) cards.push({ type: "pc_detail_attent_banner" } as (typeof cards)[number]);
  return { ret: 0, data: { CardList: cards } };
}
const read = async (options: Parameters<typeof fixture>[0] = {}) =>
  createTencentSource({
    now: () => now,
    fetch: vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify(fixture(options)))),
  }).fetchWork(cid);

describe("Tencent explicitly single feature directory", () => {
  it("uses source single-count and video identity without guessing from its title", async () => {
    const work = await read();
    expect(work.releaseState).toBe("released");
    expect(work.episodesComplete).toBe(true);
    expect(work.episodes).toEqual([]);
    expect(work.feature).toEqual({
      id: "s4102s8nb9y",
      title: "九劫焚天",
      access: "paid",
      availableAt: null,
      durationSeconds: 5942,
    });
    expect(work.directoryWarning).toBeNull();
  });
  it("accepts exact single-count subtitle when the introduction has no count", async () => {
    expect((await read({ total: "", subtitle: "全1集" })).feature).toBeDefined();
    expect((await read({ total: "", subtitle: "全11集" })).feature).toBeUndefined();
    expect((await read({ total: "", subtitle: "全101集" })).feature).toBeUndefined();
    expect((await read({ total: "2", subtitle: "全1集" })).feature).toBeUndefined();
  });
  it("requires actual positive source identity and duration", async () => {
    for (const video of [{ cid: "other" }, { vid: "invalid" }, { duration: "0" }, { is_trailer: "" }]) {
      expect((await read({ video })).feature).toBeUndefined();
    }
  });
  it("rejects mixed positive features, split videos and unknown extra entries", async () => {
    for (const extra of [
      { cid, vid: "e4101lywmhm", title: "另一条正片", is_trailer: "0", duration: "3611" },
      { cid, vid: "e4101lywmhm", title: "下", is_trailer: "0", duration: "1000" },
      { title: "未知内容" },
    ]) {
      const work = await read({ extra: [extra] });
      expect(work.feature).toBeUndefined();
      expect(work.episodesComplete).toBe(false);
    }
  });
  it("excludes explicitly marked trailers but never infers release from a future timestamp", async () => {
    expect(
      (await read({ extra: [{ cid, vid: "e4101lywmhm", title: "预告", is_trailer: "1" }] })).feature,
    ).toBeDefined();
    expect((await read({ video: { publish_date: "2026-12-01 00:00:00" } })).feature).toBeUndefined();
    expect((await read({ video: { publish_date: "unknown-date" } })).feature).toBeUndefined();
    expect(
      (await read({ video: { uni_imgtag: JSON.stringify({ tag_2: { text: "无版权" } }) } })).feature,
    ).toBeUndefined();
    expect((await read({ upcoming: true })).feature).toBeUndefined();
  });
  it("records an explicit production extra separately from a verified unique feature", async () => {
    const work = await read({
      extra: [{ cid, vid: "e4101lywmhm", title: "逐帧拉片特辑", is_trailer: "0", duration: "3611" }],
    });
    expect(work.feature?.id).toBe("s4102s8nb9y");
    expect(work.episodesComplete).toBe(true);
    expect(work.excludedExtras).toEqual([{ id: "e4101lywmhm", title: "逐帧拉片特辑", reason: "制作及幕后附加视频" }]);
  });
  it("preserves past release time and the existing numbered episode path", async () => {
    expect((await read({ video: { publish_date: "2010-01-01 00:00:00" } })).feature?.availableAt).toBe(
      "2009-12-31T16:00:00.000Z",
    );
    const numbered = await read({ video: { title: "1", c_title_output: "01" } });
    expect(numbered.feature).toBeUndefined();
    expect(numbered.episodes).toHaveLength(1);
    expect(numbered.episodesComplete).toBe(true);
    expect((await read({ next: true })).feature).toBeUndefined();
  });
});
