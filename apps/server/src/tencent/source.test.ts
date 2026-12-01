import { describe, expect, it, vi } from "vitest";
import { createTencentSource } from "./source";
import { parseEpisode } from "./parsers";
import { createTencentFetch } from "./fetch";

const cid = "mzc0020027yzd9e";
const episode = (n: number, extra = {}) => ({
  type: "pc_web_episode_list",
  params: {
    cid,
    vid: `q0043cz9x${String(n).padStart(2, "0")}`,
    title: String(n),
    is_trailer: "0",
    duration: "1200",
    ...extra,
  },
});
const intro = {
  type: "pc_introduction",
  children_list: {
    0: {
      cards: [{ params: { "report.cid": cid, title: "测试动漫", type: "3", cover_year: "2022", episode_all: "100" } }],
    },
  },
};
function directory(numbers: number[], tabs: unknown[] = []) {
  return {
    type: "pc_web_episode_list",
    params: { tabs: JSON.stringify(tabs), is_all_data: "true", has_next: "false" },
    children_list: { 0: { cards: numbers.map((n) => episode(n)) } },
  };
}
const result = (cards: unknown[]) => new Response(JSON.stringify({ ret: 0, data: { CardList: cards } }));
describe("Tencent public source", () => {
  it("fetches each directory tab and never expands a stated total into released episodes", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        result([
          intro,
          directory(
            [1, 2],
            [
              { begin: 1, end: 2, selected: true },
              { begin: 3, end: 4, page_context: `cid=${cid}&episode_begin=3` },
            ],
          ),
        ]),
      )
      .mockResolvedValueOnce(result([directory([3, 4])]));
    const work = await createTencentSource({ fetch: fetcher }).fetchWork(cid);
    expect(work.episodes.map((e) => e.number)).toEqual([1, 2, 3, 4]);
    expect(work.totalEpisodes).toBe(100);
    expect(work.episodesComplete).toBe(true);
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body)).page_context.episode_begin).toBe("3");
  });
  it("rejects repeated pagination responses rather than declaring a partial directory complete", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        result([intro, directory([1], [{ begin: 2, end: 2, page_context: `cid=${cid}&episode_begin=2` }])]),
      )
      .mockResolvedValueOnce(result([directory([1])]));
    await expect(createTencentSource({ fetch: fetcher }).fetchWork(cid)).rejects.toThrow("分页身份");
  });
  it("passes operation cursors in page params and validates all partially returned tab ranges", async () => {
    const tabs = [
      { begin: 1, end: 2, selected: true },
      { begin: 3, end: 4, page_context: `cid=${cid}&page_num=1` },
    ];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const page = JSON.parse(String(init?.body)).page_params.page_num;
      const card = directory(page === "1" ? [3, 4] : [1, 2], tabs);
      card.params.is_all_data = "false";
      card.params.has_next = "true";
      for (const child of card.children_list[0].cards) {
        Object.assign(child.params, { c_title_output: child.params.title, title: `第${child.params.title}话 集名` });
      }
      return result(page === "1" ? [card] : [intro, card]);
    });
    const work = await createTencentSource({ fetch: fetcher }).fetchWork(cid);
    expect(work.episodes.map((entry) => entry.number)).toEqual([1, 2, 3, 4]);
    expect(work.episodesComplete).toBe(true);
  });
  it("does not call a directory complete when one full-episode identity is malformed", async () => {
    const card = directory([1, 2]);
    card.children_list[0].cards[1].params.vid = "invalid";
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(result([intro, card]));
    const work = await createTencentSource({ fetch: fetcher }).fetchWork(cid);
    expect(work.episodes.map((entry) => entry.number)).toEqual([1]);
    expect(work.episodesComplete).toBe(false);
  });
  it("ignores explicit links to other cover seasons alongside the actual episode list", async () => {
    const card = directory([1, 2]);
    const navigation = {
      type: "pc_web_episode_list",
      params: {
        "card_render@item_type": "28",
        page_type: "detail_operation",
        page_id: "vsite_episode_list",
        page_context: "cid=mzc002005apkyut",
        title: "第2季",
      },
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        result([intro, { ...card, children_list: { 0: { cards: [...card.children_list[0].cards, navigation] } } }]),
      );
    const work = await createTencentSource({ fetch: fetcher }).fetchWork(cid);
    expect(work.episodes.map((entry) => entry.number)).toEqual([1, 2]);
    expect(work.episodesComplete).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects missing tabs and does not follow source URLs", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(result([intro, directory([1], [{ begin: 2, page_context: "cid=other" }])]));
    const work = await createTencentSource({ fetch: fetcher }).fetchWork(cid);
    expect(work.episodesComplete).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("reports a real rank-provider outage instead of publishing an invented board", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("unavailable", { status: 503 }));
    await expect(createTencentSource({ fetch: fetcher }).fetchBoard("hot")).rejects.toThrow("503");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("keeps split episodes and unnumbered positive videos unresolved with a specific reason", async () => {
    const card = directory([1]);
    card.children_list[0].cards.push(episode(1, { vid: "v0043cz9x22", title: "1下", c_title_output: "1" }));
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(result([intro, card]));
    const work = await createTencentSource({ fetch: fetcher }).fetchWork(cid);
    expect(work.episodesComplete).toBe(false);
    expect(work.directoryWarning).toContain("上下分片");
    const named = directory([1]);
    named.children_list[0].cards.push(episode(2, { title: "买东西记" }));
    const second = await createTencentSource({
      fetch: vi.fn<typeof fetch>().mockResolvedValueOnce(result([intro, named])),
    }).fetchWork(cid);
    expect(second.episodesComplete).toBe(false);
    expect(second.directoryWarning).toContain("缺少明确集号");
  });
  it("validates duration independently from episode numbers", () => {
    expect(parseEpisode(episode(1, { duration: "10800.5" }), cid)?.number).toBe(1);
    expect(parseEpisode(episode(1, { duration: "0" }), cid)).toBeNull();
    expect(parseEpisode(episode(1, { duration: "999999999" }), cid)).toBeNull();
    expect(parseEpisode(episode(1, { duration: "Infinity" }), cid)).toBeNull();
  });
  it("does not count unnumbered extras as numbered episodes when every explicit tab range is verified", async () => {
    const card = directory([1, 2], [{ begin: 1, end: 2, selected: true }]);
    card.children_list[0].cards.push(episode(3, { title: "角色特别篇", c_title_output: "角色特别篇" }));
    const work = await createTencentSource({
      fetch: vi.fn<typeof fetch>().mockResolvedValueOnce(result([intro, card])),
    }).fetchWork(cid);
    expect(work.episodes.map((e) => e.number)).toEqual([1, 2]);
    expect(work.episodesComplete).toBe(true);
  });
  it("reads genuine search IDs and rejects duplicate/incomplete pages", async () => {
    const data = {
      data: {
        ErrCode: 0,
        Results: [
          {
            ChannelID: "3",
            ChannelName: "动漫",
            Result: { TotalNum: 1, ListInfo: [{ ID: cid, Query: "测试动漫", VideoType: "3" }] },
          },
        ],
      },
    };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(data)));
    expect(await createTencentSource({ fetch: fetcher }).fetchBoard("search")).toEqual([
      { id: cid, title: "测试动漫", rank: 1, year: null, posterUrl: null },
    ]);
    data.data.Results[0].Result.TotalNum = 2;
    const duplicate = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify(data)));
    await expect(createTencentSource({ fetch: duplicate }).fetchBoard("search")).rejects.toThrow("不完整或重复");
  });
  it("only accepts confirmed full episodes and preserves explicit paid access", () => {
    expect(parseEpisode(episode(2, { uni_imgtag: JSON.stringify({ tag_2: { text: "超前点映" } }) }), cid)?.access).toBe(
      "paid",
    );
    expect(parseEpisode(episode(2), cid)?.access).toBe("unknown");
    expect(parseEpisode(episode(2, { uni_imgtag: JSON.stringify({ tag_2: { text: "SVIP" } }) }), cid)?.access).toBe(
      "paid",
    );
    expect(parseEpisode(episode(2, { is_trailer: "1" }), cid)).toBeNull();
    expect(parseEpisode(episode(2, { uni_imgtag: JSON.stringify({ tag_2: { text: "预告" } }) }), cid)).toBeNull();
    expect(
      parseEpisode(episode(2, { publish_date: "2026-12-05 10:00:00" }), cid, Date.parse("2026-11-29T00:00:00Z")),
    ).toBeNull();
    expect(parseEpisode(episode(2, { cid: "other" }), cid)).toBeNull();
  });
  it("does not send requests to arbitrary hosts or follow redirects", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"));
    await expect(createTencentFetch(fetcher)("https://evil.example/x")).rejects.toThrow("不受信任");
    await createTencentFetch(fetcher)("https://pbaccess.video.qq.com/test");
    expect(fetcher.mock.calls[0][1]?.redirect).toBe("error");
  });
  it("honors caller cancellation and rejects malformed responses", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, options) => {
      options?.signal?.throwIfAborted();
      return new Response("<html>");
    });
    await expect(
      createTencentFetch(fetcher)("https://pbaccess.video.qq.com/test", undefined, controller.signal),
    ).rejects.toBeDefined();
    await expect(createTencentFetch(fetcher)("https://pbaccess.video.qq.com/test")).rejects.toThrow("有效 JSON");
  });
});
