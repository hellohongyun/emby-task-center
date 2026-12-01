import type { TencentBoardEntry, TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import type { createTencentFetch } from "./fetch";
import {
  categoryRankMain,
  parseRankPage,
  rankPayload,
  selectRank,
  type RankBoard,
  type RankSelection,
} from "./rank-parsers";

const URL = "https://pbaccess.video.qq.com/trpc.tencentvideohotlistdata.hotlistdata.HotListHttp/GetHotListHttp";
const PAGE_SIZE = 30;

/** Only a successful end-of-read comparison can establish this recoverable condition. */
export class TencentRankSnapshotChangedError extends Error {
  readonly code = "TENCENT_RANK_SNAPSHOT_CHANGED";
  constructor() {
    super("腾讯榜单分页期间排名变化，请稍后重试");
    this.name = "TencentRankSnapshotChangedError";
  }
}

/** Protocol and pagination follow the official Android client's rankboard implementation. */
export function createTencentRankSource(request: ReturnType<typeof createTencentFetch>, now: () => number = Date.now) {
  const saved = new Map<TencentCategory, { at: number; rank: Record<string, unknown> }>();
  const read = (filterValue: string, page: number, signal?: AbortSignal) =>
    request(
      URL,
      {
        type: 3,
        hotPageNum: page,
        hotPageSize: PAGE_SIZE,
        sceneID: 1,
        version: "26081109_vue3",
        filterValue,
        extraInfo: { isNewMarkLabel: "0" },
      },
      signal,
    );
  async function selection(board: RankBoard, category: TencentCategory, signal?: AbortSignal): Promise<RankSelection> {
    let cached = saved.get(category);
    if (!cached || now() < cached.at || now() - cached.at >= 5 * 60_000) {
      const global = rankPayload(await read("", 0, signal));
      const main = categoryRankMain(global, category);
      const rank = rankPayload(await read(new URLSearchParams({ rankMain: main }).toString(), 0, signal));
      if (categoryRankMain(rank, category) !== main) throw new Error("腾讯榜单主分类发生变化，请稍后重试");
      cached = { at: now(), rank };
      saved.set(category, cached);
    }
    return selectRank(cached.rank, board, category);
  }
  const fetchOnce = async (
    board: RankBoard,
    signal?: AbortSignal,
    category: TencentCategory = "anime",
  ): Promise<TencentBoardEntry[]> => {
    try {
      const selected = await selection(board, category, signal);
      const filter = new URLSearchParams({ rankMain: selected.main, rankSub: selected.sub }).toString();
      const first = parseRankPage(await read(filter, 0, signal), selected, 0, PAGE_SIZE);
      const entries = [...first.entries],
        total = first.total;
      const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
      if (first.entries.length !== Math.min(PAGE_SIZE, total)) throw new Error("腾讯榜单首页数量不完整");
      for (let page = 1; page < pages; page++) {
        const current = parseRankPage(await read(filter, page, signal), selected, page, PAGE_SIZE);
        if (current.total !== total || current.entries.length !== Math.min(PAGE_SIZE, total - page * PAGE_SIZE))
          throw new Error("腾讯榜单分页期间数量变化或部分缺失，请稍后重试");
        entries.push(...current.entries);
      }
      if (new Set(entries.map((item) => item.id)).size !== entries.length)
        throw new Error("腾讯榜单分页出现重复作品，保留上次有效数据");
      parseRankPage(await read(filter, pages, signal), selected, pages, PAGE_SIZE, true);
      if (pages > 1) {
        const checked = parseRankPage(await read(filter, 0, signal), selected, 0, PAGE_SIZE);
        if (
          checked.total !== total ||
          checked.entries.map((item) => item.id).join(",") !== first.entries.map((item) => item.id).join(",")
        )
          throw new TencentRankSnapshotChangedError();
      }
      return entries;
    } catch (error) {
      saved.delete(category);
      throw error;
    }
  };
  return async (board: RankBoard, signal?: AbortSignal, category: TencentCategory = "anime") => {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      try {
        return await fetchOnce(board, signal, category);
      } catch (error) {
        signal?.throwIfAborted();
        if (!(error instanceof TencentRankSnapshotChangedError) || attempt > 0) throw error;
        // Discard the entire interrupted snapshot. The second attempt rediscovers configuration
        // and reads every page afresh; no rows from the first attempt can be published.
      }
    }
  };
}
