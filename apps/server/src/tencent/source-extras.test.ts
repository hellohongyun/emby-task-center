import { describe, expect, it, vi } from "vitest";
import { createTencentSource } from "./source";
import { classifyTencentExtra } from "./source-extras";

const cid = "mzc00200qatest1";
const leaf = (title: string, extra: Record<string, unknown> = {}) => ({
  type: "pc_web_episode_list",
  params: {
    cid,
    vid: "x4102qatest1",
    title,
    c_title_output: title,
    play_title: title,
    duration: "1200",
    is_trailer: "0",
    ...extra,
  },
});
const numbered = leaf("1", { vid: "x4102qatest2", play_title: "第1集" });
async function read(extras: ReturnType<typeof leaf>[]) {
  return createTencentSource({
    fetch: vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            ret: 0,
            data: {
              CardList: [
                {
                  type: "pc_introduction",
                  children_list: {
                    list: {
                      cards: [{ params: { "report.cid": cid, title: "测试动画", type: "3", episode_all: "20" } }],
                    },
                  },
                },
                {
                  type: "pc_web_episode_list",
                  params: { is_all_data: "true", has_next: "false", tabs: "" },
                  children_list: { list: { cards: [numbered, ...extras] } },
                },
              ],
            },
          }),
        ),
    ),
  }).fetchWork(cid);
}
describe("Tencent explicit supplementary directory content", () => {
  it("recognizes alternate editions in a validated unpaginated numbered series directory", async () => {
    const work = await read([leaf("导演剪辑版")]);
    expect(work.episodesComplete).toBe(true);
    expect(work.excludedExtras).toHaveLength(1);
  });
  it.each([
    "《测试动画》小剧场第12期",
    "主创揭秘《测试动画》！",
    "角色CV配音老师和你聊聊本季",
    "《剑来2》动画制作组手写信",
    "陈平安角色曲《本心》",
    "小剧场-游乐场一日游",
    "小剧场-开学第一天",
    "斩神小剧场-游园会",
    "收官纪录片第1期",
    "联动彩蛋 | 炎帝终章，武祖接棒！《武动乾坤 第7季》周日接档",
    "系列回顾 | 武动乾坤7先导集 · 过往磨砺，皆为序章",
  ])("excludes explicit extra %s without blocking numbered full episodes", async (title) => {
    const work = await read([leaf(title, { duration: "2902" })]);
    expect(work.episodesComplete).toBe(true);
    expect(work.episodes.map((episode) => episode.number)).toEqual([1]);
    expect(work.excludedExtras).toEqual([{ id: "x4102qatest1", title, reason: expect.any(String) }]);
    expect(work.directoryWarning).toBeNull();
  });
  it.each(["神秘的魂殿", "鹬蚌相争", "番外", "特别篇", "未知内容"])(
    "keeps unclassified unnumbered video %s unresolved",
    async (title) => {
      const work = await read([leaf(title, { duration: "100" })]);
      expect(work.episodesComplete).toBe(false);
      expect(work.excludedExtras).toEqual([]);
      expect(work.directoryWarning).toContain("缺少明确集号");
    },
  );
  it("does not discard numbered stories or ignore malformed supplementary identities", async () => {
    expect(classifyTencentExtra(leaf("主创揭秘测试动画"), cid)).toBeNull();
    expect(classifyTencentExtra(leaf("3", { play_title: "第3集 主创揭秘故事" }), cid)).toBeNull();
    expect(classifyTencentExtra(leaf("2", { play_title: "第2集 小剧场-游园会" }), cid)).toBeNull();
    expect(classifyTencentExtra(leaf("第2话 小剧场-游园会"), cid)).toBeNull();
    expect(classifyTencentExtra(leaf("第十二集 小剧场-游园会"), cid)).toBeNull();
    for (const extra of [{ cid: "other" }, { vid: "invalid" }, { duration: "0" }, { is_trailer: "" }]) {
      expect(classifyTencentExtra(leaf("角色曲《本心》", extra), cid)).toBeNull();
      expect((await read([leaf("角色曲《本心》", extra)])).episodesComplete).toBe(false);
    }
  });
  it("does not let a recognized extra conceal an unrelated malformed full episode", async () => {
    const work = await read([leaf("角色曲《本心》"), leaf("2", { vid: "invalid" })]);
    expect(work.excludedExtras).toHaveLength(1);
    expect(work.episodesComplete).toBe(false);
  });
  it("requires an existing numeric main directory before excluding explicit alternate cuts and branches", () => {
    const context = { primaryTitle: "测试动画", numberedDirectory: true };
    for (const title of ["测试动画结局 90分钟版", "测试动画结局 导演剪辑版", "导演剪辑版", "测试动画·角色篇第1集"]) {
      expect(classifyTencentExtra(leaf(title), cid, context)).toMatchObject({ title, reason: expect.any(String) });
      expect(classifyTencentExtra(leaf(title), cid)).toBeNull();
      expect(classifyTencentExtra(leaf(title), cid, { ...context, numberedDirectory: false })).toBeNull();
    }
    expect(classifyTencentExtra(leaf("其他动画·角色篇第1集"), cid, context)).toBeNull();
    expect(classifyTencentExtra(leaf("2", { play_title: "第2集 联动彩蛋 | 新故事" }), cid, context)).toBeNull();
    expect(classifyTencentExtra(leaf("90分钟的冒险"), cid, context)).toBeNull();
  });
});
