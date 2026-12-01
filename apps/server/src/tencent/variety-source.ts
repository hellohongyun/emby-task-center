import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { children, record, str, type RecordValue } from "./parsers";
import { createVarietyCollector } from "./variety-parsers";
import { readVarietyPages, varietyChapter, type VarietyFetchPage } from "./variety-pages";
import { scopeVarietyYear } from "./variety-scope";

export async function parseVarietyDirectory(
  details: TencentWorkDetails,
  cards: RecordValue[],
  fetchPage: VarietyFetchPage,
  now: () => number,
  signal?: AbortSignal,
): Promise<TencentWorkDetails> {
  let first = cards.find((card) => card.type === "pc_web_episode_list");
  if (!first) return { ...details, directoryWarning: "腾讯综艺尚未提供可核实的正片目录" };
  let requests = 0;
  const boundedFetch: VarietyFetchPage = async (...args) => {
    if (++requests > 100) throw new Error("腾讯综艺整部目录请求超过上限");
    return fetchPage(...args);
  };
  const scoped = await scopeVarietyYear(first, details.id, boundedFetch, now, signal);
  if (scoped.scope) details = { ...details, directoryScope: scoped.scope };
  if (scoped.warning) return { ...details, episodes: [], episodesComplete: false, directoryWarning: scoped.warning };
  first = scoped.card;
  const readPage = scoped.fetchPage;
  const chapters = children(first)
    .map((card) => varietyChapter(card, details.id))
    .filter((chapter) => chapter !== null);
  if (chapters.length > 20 || new Set(chapters.map((chapter) => chapter.name)).size !== chapters.length)
    throw new Error("腾讯综艺章节配置重复或超过边界");
  const main = chapters.find((chapter) => chapter.name === "正片");
  if (main && !main.selected) {
    first = (await readPage(details.id, main.context, signal)).find((card) => card.type === "pc_web_episode_list");
    if (!first) throw new Error("腾讯综艺正片章节未返回有效目录");
  } else if (chapters.some((chapter) => chapter.selected && chapter.name !== "正片"))
    throw new Error("腾讯综艺当前章节不是已确认正片目录");
  const collector = createVarietyCollector(details.id, now, details.totalEpisodes);
  for (const card of await readVarietyPages(first, details.id, readPage, signal)) collector.add(card);
  for (const chapter of chapters.filter((chapter) =>
    /^(?:加更|纯享|特辑|花絮|直播回放|会员专享|衍生)$/.test(chapter.name),
  )) {
    const firstExtra = (await readPage(details.id, chapter.context, signal)).find(
      (card) => card.type === "pc_web_episode_list",
    );
    if (!firstExtra) throw new Error("腾讯综艺附加章节缺少有效结果");
    for (const card of await readVarietyPages(firstExtra, details.id, readPage, signal))
      collector.add(card, chapter.name);
  }
  const result = collector.finish();
  const complete = result.episodes.length > 0 && result.warnings.length === 0;
  const intro = record(children(cards.find((c) => c.type === "pc_introduction")!)[0]?.params);
  const awaiting = str(intro.tag_text) === "预告片" && cards.some((c) => c.type === "pc_detail_attent_banner");
  return {
    ...details,
    episodes: result.episodes,
    excludedExtras: result.extras,
    episodesComplete: complete,
    releaseState: result.episodes.length ? "released" : awaiting ? "upcoming" : "unknown",
    directoryWarning: complete ? null : result.warnings.join("；") || "腾讯综艺正片期号与分片尚未完整核实",
  };
}
