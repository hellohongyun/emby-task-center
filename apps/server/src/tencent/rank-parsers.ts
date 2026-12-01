import type { TencentBoard, TencentBoardEntry, TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import { array, imageUrl, record, str, validId } from "./parsers";
import { categoryField, categorySource } from "./source-categories";
import { TencentBoardUnsupportedError } from "./source-errors";

export type RankBoard = Exclude<TencentBoard, "search">;
export const rankNames: Record<RankBoard, string> = { hot: "热播榜", rising: "飙升榜", upcoming: "期待榜" };
const descriptions: Record<RankBoard, RegExp> = { hot: /实时热度值/, rising: /实时飙升幅度/, upcoming: /新增预约量/ };
export interface RankSelection {
  main: string;
  sub: string;
  board: RankBoard;
  category?: TencentCategory;
}

export function rankPayload(value: unknown) {
  const root = record(value),
    data = record(root.data),
    rank = record(data.hotRank);
  if (root.ret !== 0 || data.errorCode !== 0 || data.type !== 3 || !Array.isArray(rank.itemList))
    throw new Error("腾讯榜单接口或结构异常，保留上次有效数据");
  return rank;
}
function filterValue(
  rank: Record<string, unknown>,
  line: string,
  parameter: string,
  name: string,
  allowUnsupported = false,
): string {
  const filter = record(record(rank.filters)[line]);
  const values = array(filter.filterValue).map(record);
  if (
    filter.paramName !== parameter ||
    !values.length ||
    values.some((item) => !str(item.name).trim() || !/^[a-zA-Z0-9_-]{1,128}$/.test(str(item.paramVal)))
  )
    throw new Error("腾讯榜单分类配置无法确认，保留上次有效数据");
  const matches = values.filter((item) => item.name === name);
  if (!matches.length && allowUnsupported) throw new TencentBoardUnsupportedError(`腾讯当前分类未提供${name}`);
  if (matches.length !== 1) throw new Error("腾讯榜单分类配置无法确认，保留上次有效数据");
  return str(matches[0].paramVal);
}
export const categoryRankMain = (rank: Record<string, unknown>, category: TencentCategory = "anime") =>
  filterValue(rank, "firstLine", "rankMain", categorySource(category).name);
export const animeRankMain = (rank: Record<string, unknown>) => categoryRankMain(rank);
export function selectRank(
  rank: Record<string, unknown>,
  board: RankBoard,
  category: TencentCategory = "anime",
): RankSelection {
  return {
    main: categoryRankMain(rank, category),
    sub: filterValue(rank, "secondLine", "rankSub", rankNames[board], true),
    board,
    ...categoryField(category),
  };
}
export function parseRankPage(
  value: unknown,
  selection: RankSelection,
  page: number,
  pageSize: number,
  terminal = false,
) {
  const rank = rankPayload(value),
    total = rank.totalNum,
    items = rank.itemList as unknown[];
  if (!Number.isSafeInteger(total) || (total as number) < 0 || (total as number) > 1000 || items.length > pageSize)
    throw new Error("腾讯榜单分页数量异常，保留上次有效数据");
  // The native API returns an empty, unlabelled total=0 frame after the final page.
  if (terminal) {
    if (total !== 0 || items.length !== 0) throw new Error("腾讯榜单结束页未确认，保留上次有效数据");
    return { total: 0, entries: [] as TencentBoardEntry[] };
  }
  const category = selection.category ?? "anime";
  const current = selectRank(rank, selection.board, category);
  if (
    current.main !== selection.main ||
    current.sub !== selection.sub ||
    !descriptions[selection.board].test(str(rank.desc))
  )
    throw new Error(
      `腾讯${categorySource(category).name}${rankNames[selection.board]}响应身份不一致，保留上次有效数据`,
    );
  const entries = items.map((item, index): TencentBoardEntry => {
    const row = record(item),
      doc = record(row.doc),
      video = record(row.videoInfo),
      title = str(video.title).trim();
    if (
      doc.dataType !== 2 ||
      !validId(str(doc.id)) ||
      video.videoType !== categorySource(category).videoType ||
      !title ||
      video.siteENName !== "qq"
    )
      throw new Error("腾讯榜单作品身份或所选分类无法确认，保留上次有效数据");
    const year = Number(video.year);
    return {
      ...categoryField(category),
      id: str(doc.id),
      title,
      rank: page * pageSize + index + 1,
      year: Number.isInteger(year) && year >= 1900 && year <= 2200 ? year : null,
      posterUrl: imageUrl(video.imgUrl),
    };
  });
  return { total: total as number, entries };
}
