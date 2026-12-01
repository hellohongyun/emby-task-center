import { describe, expect, it, vi } from "vitest";
import { createTencentEpisodeCollector } from "./source-parts";
import { createTencentSource } from "./source";

const cid = "m441e3rjq9kwpsc",
  now = Date.parse("2026-11-29T00:00:00Z");
const leaf = (title: string, id: string, params = {}) => ({
  type: "pc_web_episode_list",
  params: {
    cid,
    vid: id,
    title,
    c_title_output: "240",
    play_title: "第240话",
    video_subtitle: "同一剧情",
    is_trailer: "0",
    duration: "1000",
    publish_date: "",
    ...params,
  },
});
const upper = () => leaf("240上", "a00451k5gaz", { duration: "1063" });
const lower = () => leaf("240下", "l0045w5hv1k", { duration: "975" });
function collect(cards: ReturnType<typeof leaf>[]) {
  const collector = createTencentEpisodeCollector(cid, () => now);
  cards.forEach((card) => collector.add(card));
  return collector.finish();
}
describe("Tencent verified logical episodes from source halves", () => {
  it("combines exactly one upper and lower video while preserving both identities and summed runtime", () => {
    const result = collect([lower(), upper()]);
    expect(result.warnings).toEqual([]);
    expect(result.episodes).toHaveLength(1);
    expect(result.episodes[0]).toMatchObject({
      number: 240,
      durationSeconds: 2038,
      subtitle: "同一剧情",
      parts: [
        { id: "a00451k5gaz", label: "上", title: "240上", durationSeconds: 1063 },
        { id: "l0045w5hv1k", label: "下", title: "240下", durationSeconds: 975 },
      ],
    });
  });
  it("requires a complete unambiguous pair and never treats one half as a full episode", () => {
    for (const pieces of [
      [upper()],
      [lower()],
      [upper(), upper()],
      [upper(), lower(), leaf("240上", "q00451k5gax")],
      [upper(), lower(), leaf("240", "q00451k5gax")],
      [upper(), leaf("240中", "q00451k5gax"), lower()],
    ]) {
      const result = collect(pieces);
      expect(result.warnings.length).toBeGreaterThan(0);
    }
    expect(collect([upper()]).episodes).toEqual([]);
  });
  it("deduplicates identical repeated page videos but rejects conflicting metadata for the same ID", () => {
    expect(collect([upper(), upper(), lower()]).warnings).toEqual([]);
    expect(collect([upper(), leaf("240上", "a00451k5gaz", { duration: "1500" }), lower()]).warnings).not.toEqual([]);
    expect(collect([upper(), leaf("241", "a00451k5gaz", { c_title_output: "241" }), lower()]).warnings).not.toEqual([]);
  });
  it("accepts a missing subtitle but rejects conflicting subtitles and conflicting output numbers", () => {
    expect(collect([upper(), leaf("240下", "l0045w5hv1k", { video_subtitle: "" })]).warnings).toEqual([]);
    expect(collect([upper(), leaf("240下", "l0045w5hv1k", { video_subtitle: "不同剧情" })]).episodes).toEqual([]);
    expect(collect([upper(), leaf("241下", "l0045w5hv1k")]).warnings).not.toEqual([]);
  });
  it("uses the latest actual part time and strongest stated access, excluding unavailable or future halves", () => {
    const first = leaf("240上", "a00451k5gaz", {
      publish_date: "2026-11-27 10:00:00",
      uni_imgtag: JSON.stringify({ tag_2: { text: "VIP" } }),
    });
    const second = leaf("240下", "l0045w5hv1k", {
      publish_date: "2026-11-28 10:00:00",
      uni_imgtag: JSON.stringify({ tag_2: { text: "付费" } }),
    });
    expect(collect([first, second]).episodes[0]).toMatchObject({
      access: "paid",
      availableAt: "2026-11-28T02:00:00.000Z",
    });
    expect(collect([first, leaf("240下", "l0045w5hv1k", { publish_date: "2026-12-01 10:00:00" })]).episodes).toEqual(
      [],
    );
    expect(collect([first, leaf("240下", "l0045w5hv1k", { publish_date: "2026-02-30 10:00:00" })]).episodes).toEqual(
      [],
    );
    expect(
      collect([first, leaf("240下", "l0045w5hv1k", { uni_imgtag: JSON.stringify({ tag_2: { text: "无版权" } }) })])
        .episodes,
    ).toEqual([]);
  });
  it("publishes a fully validated numeric directory with one logical episode for the paired source videos", async () => {
    const cards = [
      leaf("239", "a00451k5ga1", { c_title_output: "239" }),
      upper(),
      lower(),
      leaf("241", "a00451k5ga2", { c_title_output: "241" }),
    ];
    const provider = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            ret: 0,
            data: {
              CardList: [
                {
                  type: "pc_introduction",
                  children_list: {
                    0: { cards: [{ params: { "report.cid": cid, title: "测试动画", type: "3", episode_all: "263" } }] },
                  },
                },
                {
                  type: "pc_web_episode_list",
                  params: { tabs: JSON.stringify([{ begin: 239, end: 241, selected: true }]) },
                  children_list: { 0: { cards } },
                },
              ],
            },
          }),
        ),
    );
    const work = await createTencentSource({ fetch: provider, now: () => now }).fetchWork(cid);
    expect(work.episodesComplete).toBe(true);
    expect(work.episodes.map((episode) => episode.number)).toEqual([239, 240, 241]);
    expect(work.episodes[1].parts).toHaveLength(2);
  });
});
