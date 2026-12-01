import { describe, expect, it } from "vitest";
import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { parseMovieVersions } from "./source-movie-versions";

const cid = "mzc0020062b3p6v",
  now = Date.parse("2026-11-30T00:00:00Z");
const details: TencentWorkDetails = {
  id: cid,
  category: "movie",
  title: "电影标题",
  year: 2026,
  posterUrl: null,
  overview: "",
  tmdbId: null,
  releaseState: "unknown",
  episodes: [],
  episodesComplete: false,
  totalEpisodes: null,
  updateText: null,
};
function leaf(language: string, suffix: string, extra: Record<string, unknown> = {}) {
  return {
    type: "pc_web_episode_list",
    params: {
      cid,
      vid: `r4103abc${suffix}`,
      title: `电影标题（${language === "英语" ? "原声" : language}版）`,
      is_trailer: "0",
      is_no_store_watch_history: "0",
      duration: "8704",
      publish_date: "",
      businessInfo: JSON.stringify({ video_category: 1, language_info: { name: language } }),
      imgtag_all: JSON.stringify({ tag_2: { text: `电影-正片-${language}` } }),
      uni_imgtag: JSON.stringify({ tag_2: { text: "付费" } }),
      ...extra,
    },
  };
}
const directory = (items: unknown[]) => ({
  params: { is_all_data: "true", has_next: "false" },
  children_list: { list: { cards: items } },
});
describe("official equivalent movie audio versions", () => {
  it("preserves each VID and language while counting one film and retaining free/paid alternatives", () => {
    const result = parseMovieVersions(
      directory([
        leaf("英语", "001"),
        leaf("普通话", "002", { uni_imgtag: JSON.stringify({ tag_2: { text: "免费" } }) }),
      ]),
      details,
      now,
    );
    expect(result?.featureVersions).toHaveLength(2);
    expect(result?.feature).toMatchObject({ id: "r4103abc002", access: "free", durationSeconds: 8704 });
    expect(result?.featureVersions?.map((v) => v.access)).toEqual(["paid", "free"]);
  });
  it.each([
    "duplicate language",
    "different duration",
    "director cut",
    "different movie",
    "missing full marker",
    "foreign cid",
    "unknown extra",
    "bad date",
  ])("rejects %s", (kind) => {
    const first = leaf("英语", "001"),
      second = leaf("普通话", "002");
    if (kind === "duplicate language") Object.assign(second.params, leaf("英语", "002").params);
    if (kind === "different duration") second.params.duration = "7800";
    if (kind === "director cut") second.params.title = "电影标题（导演剪辑版）";
    if (kind === "different movie") second.params.title = "另一电影（普通话版）";
    if (kind === "missing full marker") second.params.imgtag_all = "{}";
    if (kind === "foreign cid") second.params.cid = "mzc00200foreign";
    if (kind === "bad date") second.params.publish_date = "invalid";
    const items = [first, second];
    if (kind === "unknown extra") items.push(leaf("粤语", "003", { businessInfo: "{}" }));
    expect(parseMovieVersions(directory(items), details, now)).toBeNull();
  });
  it("requires verified movie classification and complete one-page boundaries", () => {
    const card = directory([leaf("普通话", "001"), leaf("粤语", "002")]);
    expect(parseMovieVersions(card, { ...details, category: "anime" }, now)).toBeNull();
    expect(parseMovieVersions({ ...card, params: { ...card.params, has_front: "true" } }, details, now)).toBeNull();
  });
  it("does not publish future audio alternatives as currently available", () => {
    const card = directory([leaf("普通话", "001"), leaf("粤语", "002", { publish_date: "2099-01-01 00:00:00" })]);
    expect(parseMovieVersions(card, details, now)?.featureVersions).toHaveLength(1);
  });
});
