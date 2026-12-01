import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { array, children, isDirectoryNavigation, parseJson, record, str, type RecordValue } from "./parsers";
import type { VarietyFetchPage } from "./variety-pages";

function yearsOf(card: RecordValue, cid: string) {
  return children(card)
    .filter(isDirectoryNavigation)
    .flatMap((child) => {
      const p = record(child.params),
        context = str(p.page_context),
        query = new URLSearchParams(context);
      const year = query.get("year");
      return query.get("cid") === cid && year && /^\d{4}$/.test(year) && p.title === year
        ? [{ year: Number(year), context, selected: p.selected === "1" }]
        : [];
    });
}

function verifyYear(card: RecordValue, cid: string, year: number) {
  const selected = yearsOf(card, cid).filter((item) => item.selected);
  if (selected.length) {
    if (selected.length !== 1 || selected[0].year !== year) throw new Error("腾讯综艺返回了不同年度目录");
    return;
  }
  const tabs = array(parseJson(record(card.params).tabs)).map(record);
  if (!tabs.length || tabs.some((tab) => new URLSearchParams(str(tab.page_context)).get("year") !== String(year)))
    throw new Error("腾讯综艺当前年度分页身份尚未核实");
}

/** An explicit year switch narrows comparison to the user's current broadcast year only. */
export async function scopeVarietyYear(
  first: RecordValue,
  cid: string,
  fetchPage: VarietyFetchPage,
  now: () => number,
  signal?: AbortSignal,
): Promise<{
  card: RecordValue;
  fetchPage: VarietyFetchPage;
  scope?: TencentWorkDetails["directoryScope"];
  warning?: string;
}> {
  const years = yearsOf(first, cid);
  if (!years.length) return { card: first, fetchPage };
  if (years.length > 100 || new Set(years.map((item) => item.year)).size !== years.length)
    throw new Error("腾讯综艺年度配置重复或超过边界");
  const year = Number(
    new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", year: "numeric" }).format(new Date(now())),
  );
  const scope = { year, label: `${year}年度已上线正片` },
    current = years.find((item) => item.year === year);
  if (!current)
    return { card: first, fetchPage, scope, warning: `腾讯未提供${year}年度正片目录，不能用其他年度推断缺期` };
  const scopedFetch: VarietyFetchPage = async (id, context, abort) => {
    const query = new URLSearchParams(context);
    if (query.has("year") && query.get("year") !== String(year)) throw new Error("腾讯综艺分页游标超出当前年度");
    const cards = await fetchPage(id, context, abort),
      card = cards.find((item) => item.type === "pc_web_episode_list");
    if (!card) throw new Error("腾讯综艺年度目录缺少结果");
    verifyYear(card, cid, year);
    return cards;
  };
  const card = current.selected
    ? first
    : (await scopedFetch(cid, current.context, signal)).find((item) => item.type === "pc_web_episode_list")!;
  verifyYear(card, cid, year);
  return { card, fetchPage: scopedFetch, scope };
}
