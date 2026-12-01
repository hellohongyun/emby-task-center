import { array, children, isDirectoryNavigation, parseJson, positive, record, str, type RecordValue } from "./parsers";

export type VarietyFetchPage = (cid: string, context?: string, signal?: AbortSignal) => Promise<RecordValue[]>;

/** Unlike numbered drama tabs, variety tab ranges count physical videos, not issue numbers. */
export function varietyChapter(
  card: RecordValue,
  cid: string,
): { name: string; context: string; selected: boolean } | null {
  const p = record(card.params),
    context = str(p.page_context),
    query = new URLSearchParams(context);
  return p["card_render@item_type"] === "60" &&
    !p.vid &&
    !p.cid &&
    p.page_type === "detail_operation" &&
    p.page_id === "vsite_episode_list" &&
    query.get("cid") === cid &&
    query.get("chapter_name") === p.title &&
    str(p.title).length > 0
    ? { name: str(p.title), context, selected: p.selected === "1" }
    : null;
}

export async function readVarietyPages(
  first: RecordValue,
  cid: string,
  fetchPage: VarietyFetchPage,
  signal?: AbortSignal,
) {
  const physical = (card: RecordValue) =>
    children(card).filter((child) => !isDirectoryNavigation(child) && !varietyChapter(child, cid));
  const seen = new Set<string>(),
    contexts = new Set<string>(),
    result: RecordValue[] = [];
  const add = (card: RecordValue, expected?: number) => {
    const videos = physical(card);
    if (expected !== undefined && videos.length !== expected) throw new Error("腾讯综艺目录分页条数与范围不一致");
    for (const video of videos) {
      const id = str(record(video.params).vid);
      if (id && seen.has(id)) throw new Error("腾讯综艺目录分页重复，保留上次完整目录");
      if (id) seen.add(id);
      result.push(video);
    }
  };
  const fetch = async (context: string) => {
    if (!context || contexts.has(context) || contexts.size >= 100 || new URLSearchParams(context).get("cid") !== cid)
      throw new Error("腾讯综艺分页游标身份、重复或数量异常");
    contexts.add(context);
    const card = (await fetchPage(cid, context, signal)).find((c) => c.type === "pc_web_episode_list");
    if (!card) throw new Error("腾讯综艺目录缺少分页结果");
    return card;
  };
  const p = record(first.params),
    parsed = parseJson(p.tabs);
  if (p.tabs && !Array.isArray(parsed)) throw new Error("腾讯综艺分页配置异常");
  const tabs = array(parsed).map(record);
  if (tabs.length) {
    if (tabs.length > 100 || tabs.filter((tab) => tab.selected === true).length !== 1)
      throw new Error("腾讯综艺分页选中范围无法核实");
    let end = 0;
    for (const tab of tabs) {
      const begin = positive(tab.begin),
        next = positive(tab.end);
      if (!begin || !next || begin !== end + 1 || next < begin || next - begin > 500)
        throw new Error("腾讯综艺分页范围缺失或重叠");
      const card = tab.selected === true ? first : await fetch(str(tab.page_context));
      add(card, next - begin + 1);
      end = next;
    }
  } else {
    if (p.has_front === "true" || str(p.front_page_context)) throw new Error("腾讯综艺目录尚有未核实的前页");
    let card = first;
    for (;;) {
      add(card);
      const params = record(card.params);
      if (params.has_next !== "true") {
        if (params.is_all_data !== "true" || str(params.next_page_context))
          throw new Error("腾讯综艺目录结束状态未完整核实");
        break;
      }
      card = await fetch(str(params.next_page_context));
      if (!physical(card).length) throw new Error("腾讯综艺目录分页为空但尚未结束");
    }
  }
  return result;
}
