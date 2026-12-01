import { describe, expect, it, vi } from "vitest";
import { tencentCategories } from "@emby-task-center/contracts/tencent-anime";
import { createTencentSource } from "./source";
import { categorySource } from "./source-categories";
import { TencentBoardUnsupportedError } from "./source-errors";
import { parseEpisode, parseIntroduction } from "./parsers";
import { categoryExtra } from "./category-extras";
import { chartFrame, chartTerminal } from "../../../../tests/fixtures/tencent-ranks";

const cid = "mzc002001234567";
const movieLeaf = {
  type: "pc_web_episode_list",
  params: { cid, vid: "r4103abcdef", title: "真实电影正片", is_trailer: "0", duration: "8403" },
};
const introduction = (type: number) => ({
  type: "pc_introduction",
  children_list: {
    list: {
      cards: [{ params: { "report.cid": cid, title: "来源标题", type: String(type), year: "2026", episode_all: "" } }],
    },
  },
});

describe("verified Tencent category source boundaries", () => {
  it("only classifies mixed interview/easter eggs with explicit source flags and an established numeric directory", () => {
    const item = {
      ...movieLeaf,
      params: { ...movieLeaf.params, title: "采访", c_full: "0", is_no_store_watch_history: "1" },
    };
    expect(categoryExtra(item, cid, "tv", true, Date.now())).toMatchObject({ reason: "采访附加视频" });
    expect(categoryExtra(item, cid, "tv", false, Date.now())).toBeNull();
    expect(categoryExtra(item, cid, "anime", true, Date.now())).toBeNull();
    expect(categoryExtra({ ...item, params: { ...item.params, c_full: "1" } }, cid, "tv", true, Date.now())).toBeNull();
    expect(
      categoryExtra({ ...item, params: { ...item.params, c_title_output: "1" } }, cid, "tv", true, Date.now()),
    ).toBeNull();
  });
  it.each(tencentCategories)(
    "uses dynamic %s chart configuration and validates its actual content type",
    async (category) => {
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        if (body.hotPageNum === 1) return Response.json(chartTerminal());
        const frame = chartFrame("hot", 0, 30, 1),
          selected = categorySource(category);
        frame.data.hotRank.filters.firstLine.filterValue = tencentCategories.map((key) => ({
          name: categorySource(key).name,
          paramVal: `dynamic-${key}`,
        }));
        frame.data.hotRank.itemList[0].videoInfo.videoType = selected.videoType;
        return Response.json(frame);
      });
      const source = createTencentSource({ fetch: fetcher });
      const entries = await source.fetchBoard("hot", undefined, category);
      expect(entries).toHaveLength(1);
      expect(entries[0].category ?? "anime").toBe(category);
      expect(
        fetcher.mock.calls.some(([, init]) =>
          String(init?.body).includes(`rankMain=dynamic-${category}&rankSub=hot-v1`),
        ),
      ).toBe(true);
    },
  );
  it("distinguishes a valid absent chart from broken configuration or a foreign video type", async () => {
    let broken = false,
      foreign = false;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
      const frame = chartFrame("hot", 0, 30, 1);
      frame.data.hotRank.filters.secondLine.filterValue = broken ? [] : [{ name: "热播榜", paramVal: "real-current" }];
      frame.data.hotRank.itemList[0].videoInfo.videoType = foreign ? 2 : 1;
      return Response.json(frame);
    });
    await expect(
      createTencentSource({ fetch: fetcher }).fetchBoard("rising", undefined, "movie"),
    ).rejects.toBeInstanceOf(TencentBoardUnsupportedError);
    broken = true;
    await expect(
      createTencentSource({ fetch: fetcher }).fetchBoard("rising", undefined, "movie"),
    ).rejects.not.toBeInstanceOf(TencentBoardUnsupportedError);
    broken = false;
    foreign = true;
    await expect(createTencentSource({ fetch: fetcher }).fetchBoard("hot", undefined, "movie")).rejects.toThrow("分类");
  });
  it("discovers Search channel IDs by exact official names rather than equating them to video types", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      const query = new URL(String(url)).searchParams,
        page = Number(query.get("PageNum"));
      expect(query.get("ChannelID")).toBe(page ? "47" : "");
      return Response.json({
        ret: 0,
        data: {
          ErrCode: 0,
          Results: [
            {
              ChannelID: "47",
              ChannelName: "综艺",
              Result: {
                TotalNum: 51,
                ListInfo: Array.from({ length: page ? 1 : 50 }, (_, i) => ({
                  ID: `mzc00200${String(page * 50 + i).padStart(6, "0")}`,
                  Query: "来源节目",
                  VideoType: "10",
                })),
              },
            },
          ],
        },
      });
    });
    const entries = await createTencentSource({ fetch: fetcher }).fetchBoard("search", undefined, "variety");
    expect(entries).toHaveLength(51);
    expect(entries.at(-1)).toMatchObject({ category: "variety", rank: 51 });
  });
  it("rejects mismatched detail category and accepts explicit documentary episode labels only at the start", () => {
    expect(() => parseIntroduction(cid, [introduction(1)], "tv")).toThrow("分类");
    expect(parseIntroduction(cid, [introduction(9)], "documentary")).toMatchObject({ category: "documentary" });
    expect(parseEpisode({ ...movieLeaf, params: { ...movieLeaf.params, title: "第1集：热带海域" } }, cid)?.number).toBe(
      1,
    );
    expect(
      parseEpisode({ ...movieLeaf, params: { ...movieLeaf.params, title: "故事里的第1集：回忆" } }, cid),
    ).toBeNull();
  });
  it("only explicit movie classification permits one complete unnumbered feature without a total", async () => {
    const frame = (type: number, videos = [movieLeaf]) => ({
      ret: 0,
      data: {
        CardList: [
          introduction(type),
          {
            type: "pc_web_episode_list",
            params: { is_all_data: "true", has_next: "false", tabs: "" },
            children_list: { list: { cards: videos } },
          },
        ],
      },
    });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(frame(1)));
    expect((await createTencentSource({ fetch: fetcher }).fetchWork(cid, undefined, "movie")).feature).toMatchObject({
      id: "r4103abcdef",
    });
    fetcher.mockImplementation(async () => Response.json(frame(9)));
    expect(
      (await createTencentSource({ fetch: fetcher }).fetchWork(cid, undefined, "documentary")).feature,
    ).toBeUndefined();
    fetcher.mockImplementation(async () =>
      Response.json(frame(1, [movieLeaf, { ...movieLeaf, params: { ...movieLeaf.params, vid: "x4103abcdef" } }])),
    );
    expect((await createTencentSource({ fetch: fetcher }).fetchWork(cid, undefined, "movie")).episodesComplete).toBe(
      false,
    );
  });
});
