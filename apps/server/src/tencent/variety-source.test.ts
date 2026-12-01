import { describe, expect, it, vi } from "vitest";
import { createTencentSource } from "./source";
import { createVarietyCollector, varietyMarker } from "./variety-parsers";
import { readVarietyPages } from "./variety-pages";

const cid = "mzc002001bk7moh",
  now = () => Date.parse("2026-11-30T10:00:00Z");
function video(title: string, suffix: string, extra: Record<string, unknown> = {}) {
  return {
    type: "pc_web_episode_list",
    params: {
      cid,
      vid: `v4103abc${suffix.padStart(3, "0")}`,
      title,
      c_title_output: title,
      is_trailer: "0",
      duration: "4408",
      publish_date: "2026-11-28 00:00:00",
      ...extra,
    },
  };
}
function directory(videos: unknown[], tabs: unknown[] = []) {
  return {
    type: "pc_web_episode_list",
    params: { tabs: JSON.stringify(tabs), is_all_data: "true", has_next: "false" },
    children_list: { list: { cards: videos } },
  };
}

describe("variety source periods, physical pages and extras", () => {
  it("preserves actual issue identity, combines different upper/lower stories and includes paid main content", () => {
    const c = createVarietyCollector(cid, now);
    c.add(video("第8期上：泼水大战", "001", { uni_imgtag: JSON.stringify({ tag_2: { text: "VIP" } }) }));
    c.add(
      video("第8期下：豪门虐恋", "002", {
        duration: "4642",
        publish_date: "2026-11-29 00:00:00",
        uni_imgtag: JSON.stringify({ tag_2: { text: "SVIP抢先看" } }),
      }),
    );
    for (const [i, title] of [
      "第8期加更：猜词PK",
      "第8期还有加更：画功挑战",
      "先导片上：出发",
      "第8期上纯享·比赛",
      "加更第8期：默契挑战",
      "第8期特别加更：表演",
    ].entries())
      c.add(video(title, String(i + 3)));
    const result = c.finish();
    expect(result.warnings).toEqual([]);
    expect(result.episodes).toHaveLength(1);
    expect(result.episodes[0]).toMatchObject({
      number: 8,
      label: "第8期",
      period: { issue: 8 },
      access: "paid",
      durationSeconds: 9050,
      availableAt: "2026-11-28T16:00:00.000Z",
    });
    expect(result.episodes[0].parts?.map((part) => part.title)).toEqual(["第8期上：泼水大战", "第8期下：豪门虐恋"]);
    expect(result.extras).toHaveLength(6);
  });
  it("requires all planned main issues before classifying unnumbered front/end specials", () => {
    const read = (complete: boolean) => {
      const c = createVarietyCollector(cid, now, 2);
      c.add(video("第1期：明确正片", "001"));
      if (complete) c.add(video("第2期：明确正片", "002"));
      c.add(video("出发团出发前 上集：开场", "003"));
      c.add(video("毕业派对：收官", "004"));
      return c.finish();
    };
    expect(read(false).warnings.join()).toContain("未将其直接忽略");
    expect(read(false).episodes).toHaveLength(1);
    expect(read(true).warnings).toEqual([]);
    expect(read(true).extras).toHaveLength(2);
    expect(read(true).episodes.map((e) => e.number)).toEqual([1, 2]);
  });
  it("uses an explicit valid calendar date as a stable internal key and never array order", () => {
    const c = createVarietyCollector(cid, now);
    c.add(video("20261129期：喜剧舞台", "001"));
    c.add(video("2026-11-28期：另一舞台", "002"));
    const result = c.finish();
    expect(result.episodes.map((e) => e.number)).toEqual([20261128, 20261129]);
    expect(result.episodes[1]).toMatchObject({ label: "2026-11-29期", period: { date: "2026-11-29" } });
    for (const title of ["20260230期：不存在的日期", "舞台20261129", "第0期：非法", "幕后故事第8期上"])
      expect(varietyMarker({ title })).toBeNull();
  });
  it.each([
    "duplicate upper",
    "middle unknown",
    "invalid lower date",
    "unknown story",
    "unknown marker",
    "duplicate identity",
  ])("keeps %s unresolved", (kind) => {
    const c = createVarietyCollector(cid, now);
    c.add(video("第1期上：故事A", "001"));
    if (kind === "duplicate upper") c.add(video("第1期上：故事B", "002"));
    if (kind === "middle unknown") c.add(video("第1期中：故事B", "002"));
    if (kind === "invalid lower date") c.add(video("第1期下：故事B", "002", { publish_date: "invalid" }));
    if (kind === "unknown story") c.add(video("未知长视频", "002"));
    if (kind === "unknown marker") c.add(video("第1期下：故事B", "002", { is_trailer: "" }));
    if (kind === "duplicate identity") c.add(video("第1期下：故事B", "001"));
    expect(c.finish().warnings.length).toBeGreaterThan(0);
    if (["duplicate upper", "middle unknown"].includes(kind)) expect(c.finish().episodes).toEqual([]);
  });
  it("does not infer issue identity from publication date or use unknown video titles as extras", () => {
    const c = createVarietyCollector(cid, now);
    c.add(video("一段无期号的正片", "001"));
    expect(c.finish()).toMatchObject({ episodes: [], extras: [] });
    expect(c.finish().warnings.join()).toContain("期号");
  });
  it("exposes an aired upper without inventing a future lower, then merges when the lower airs", () => {
    const partial = createVarietyCollector(cid, now);
    partial.add(video("第3期上：已上线", "001"));
    partial.add(video("第3期下：未来正片", "002", { publish_date: "2099-01-01 00:00:00" }));
    expect(partial.finish().warnings).toEqual([]);
    expect(partial.finish().episodes[0]).toMatchObject({
      number: 3,
      label: "第3期（上）",
      period: { issue: 3 },
      parts: [{ label: "上" }],
    });
    expect(partial.finish().episodes[0].parts).toHaveLength(1);
    const complete = createVarietyCollector(cid, now);
    complete.add(video("第3期上：已上线", "001"));
    complete.add(video("第3期下：现已上线", "002"));
    expect(complete.finish().episodes).toHaveLength(1);
    expect(complete.finish().episodes[0].parts).toHaveLength(2);
    const lowerOnly = createVarietyCollector(cid, now);
    lowerOnly.add(video("第3期下：缺上篇证据", "002"));
    expect(lowerOnly.finish().warnings.length).toBeGreaterThan(0);
  });
  it("validates tab ranges as physical counts rather than the repeated logical issue numbers", async () => {
    const tabs = [
      { begin: 1, end: 2, selected: true },
      { begin: 3, end: 3, selected: false, page_context: `cid=${cid}&page_num=1&chapter_name=正片` },
    ];
    const first = directory([video("第1期上：A", "001"), video("第1期下：B", "002")], tabs);
    const request = vi.fn().mockResolvedValue([directory([video("第1期加更：C", "003")])]);
    expect(await readVarietyPages(first, cid, request)).toHaveLength(3);
    expect(request).toHaveBeenCalledOnce();
    request.mockResolvedValue([directory([video("第1期上：A", "001")])]);
    await expect(readVarietyPages(first, cid, request)).rejects.toThrow("重复");
    request.mockResolvedValue([directory([])]);
    await expect(readVarietyPages(first, cid, request)).rejects.toThrow("条数");
  });
  it("reads explicit supplemental chapter navigation independently of the main period directory", async () => {
    const nav = (name: string, selected = false) => ({
      type: "pc_web_episode_list",
      params: {
        "card_render@item_type": "60",
        title: name,
        page_type: "detail_operation",
        page_id: "vsite_episode_list",
        selected: selected ? "1" : "0",
        page_context: `cid=${cid}&chapter_name=${name}`,
      },
    });
    const intro = {
      type: "pc_introduction",
      children_list: {
        list: { cards: [{ params: { type: "10", title: "节目", "report.cid": cid, episode_all: "10" } }] },
      },
    };
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)),
        chapter = body.page_params.chapter_name;
      return Response.json({
        ret: 0,
        data: {
          CardList:
            chapter === "纯享"
              ? [directory([video("明确纯享章节的视频", "003")])]
              : [
                  intro,
                  directory([video("第1期上：A", "001"), video("第1期下：B", "002"), nav("正片", true), nav("纯享")]),
                ],
        },
      });
    });
    const work = await createTencentSource({ fetch: fetcher, now }).fetchWork(cid, undefined, "variety");
    expect(work).toMatchObject({ category: "variety", episodesComplete: true, releaseState: "released" });
    expect(work.episodes).toHaveLength(1);
    expect(work.excludedExtras).toEqual([
      { id: "v4103abc003", title: "明确纯享章节的视频", reason: "综艺纯享附加内容" },
    ]);
  });
  it("rejects an apparently complete last page whose previous directory pages were never read", async () => {
    const last = directory([video("第9期：已上线", "001")]);
    Object.assign(last.params, { has_front: "true", front_page_context: `cid=${cid}&page_num=0` });
    await expect(readVarietyPages(last, cid, vi.fn())).rejects.toThrow("前页");
  });
});
