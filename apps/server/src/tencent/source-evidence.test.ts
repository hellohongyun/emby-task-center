import { describe, expect, it, vi } from "vitest";
import { parseEpisode, parseIntroduction, relatedTencentWorks } from "./parsers";
import { createTencentSource } from "./source";

const cid = "mzc0020027yzd9e";
const intro = (date: string) => ({
  type: "pc_introduction",
  children_list: {
    0: {
      cards: [
        {
          params: {
            "report.cid": cid,
            title: "斗破苍穹年番",
            type: "3",
            cover_year: "2022",
            broadcast_time: date,
          },
        },
      ],
    },
  },
});
const navigation = (id: string, title: string) => ({
  type: "pc_web_episode_list",
  params: {
    "card_render@item_type": "28",
    page_type: "detail_operation",
    page_id: "vsite_episode_list",
    page_context: `cid=${id}&detail_page_type=1`,
    title,
  },
});
const directory = (cards: unknown[]) => ({
  type: "pc_web_episode_list",
  params: { tabs: "", is_all_data: "true", has_next: "false" },
  children_list: { 0: { cards } },
});

describe("Tencent source evidence for season matching", () => {
  it("prefers the actual release year over a generic cover year and falls back only to a valid cover year", () => {
    const card = intro("");
    const params = card.children_list[0].cards[0].params as Record<string, unknown>;
    params.cover_year = "2010";
    for (const year of ["1995", "2018", "2019"]) {
      params.year = year;
      expect(parseIntroduction(cid, [card]).year).toBe(Number(year));
      expect(parseIntroduction(cid, [card]).premiereDate).toBeNull();
    }
    params.year = "invalid";
    params.cover_year = "2022";
    expect(parseIntroduction(cid, [card]).year).toBe(2022);
    params.cover_year = "12000";
    expect(parseIntroduction(cid, [card]).year).toBeNull();
  });
  it("retains actual duration and subtitle without changing the display title or inventing an episode date", () => {
    const item = {
      type: "pc_web_episode_list",
      params: {
        cid,
        vid: "q0043cz9x20",
        title: "1",
        c_title_output: "01",
        play_title: "斗破苍穹年番 第01话",
        video_subtitle: "神秘的魂殿",
        duration: "1415",
        is_trailer: "0",
        publish_date: "",
      },
    };
    expect(parseEpisode(item, cid)).toMatchObject({
      number: 1,
      title: "斗破苍穹年番 第01话",
      subtitle: "神秘的魂殿",
      durationSeconds: 1415,
      availableAt: null,
    });
    item.params.duration = "1402.5";
    item.params.video_subtitle = "";
    const second = parseEpisode(item, cid)!;
    expect(second.durationSeconds).toBe(1402.5);
    expect(second.subtitle).toBeUndefined();
    expect(second).not.toHaveProperty("season");
  });
  it("keeps the cover broadcast date separate and rejects normalized invalid dates", () => {
    expect(parseIntroduction(cid, [intro("2022-07-31")]).premiereDate).toBe("2022-07-31");
    for (const value of ["2022-02-30", "2022-13-01", "2022", "每周日10点", "2022-07-31 10:00:00", ""])
      expect(parseIntroduction(cid, [intro(value)]).premiereDate).toBeNull();
    expect(parseIntroduction(cid, [intro("2024-02-29")]).premiereDate).toBe("2024-02-29");
  });
  it("preserves related CID labels as links without deriving a season from order or a label", () => {
    const cards = [
      directory([
        navigation("mzc002005apkyut", "缘起"),
        navigation("8j37ljw0f8hy6ha", "第2季"),
        navigation("mzc0020036ro0ux", "三年之约"),
        navigation(cid, "年番"),
        navigation("mzc0020036ro0ux", "重复"),
        navigation("bad", "非法 ID"),
        { ...navigation("mzc00200u6gslvo", "非导航"), params: { cid: "mzc00200u6gslvo", title: "非导航" } },
      ]),
    ];
    expect(relatedTencentWorks(cards, cid)).toEqual([
      { id: "mzc002005apkyut", title: "缘起" },
      { id: "8j37ljw0f8hy6ha", title: "第2季" },
      { id: "mzc0020036ro0ux", title: "三年之约" },
    ]);
  });
  it("publishes the evidence through the real source interface under a new source revision", async () => {
    const leaf = {
      type: "pc_web_episode_list",
      params: { cid, vid: "q0043cz9x20", title: "1", is_trailer: "0", duration: "1415", video_subtitle: "神秘的魂殿" },
    };
    const fetcher = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            ret: 0,
            data: {
              CardList: [intro("2022-07-31"), directory([leaf, navigation("mzc0020036ro0ux", "三年之约")])],
            },
          }),
        ),
    );
    const source = createTencentSource({ fetch: fetcher });
    expect(source.revision).toBe("6");
    const work = await source.fetchWork(cid);
    expect(work.premiereDate).toBe("2022-07-31");
    expect(work.relatedWorks).toEqual([{ id: "mzc0020036ro0ux", title: "三年之约" }]);
    expect(work.episodes[0]).toMatchObject({ durationSeconds: 1415, subtitle: "神秘的魂殿", availableAt: null });
    expect(work.episodesComplete).toBe(true);
  });
});
