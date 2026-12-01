import type {
  TencentAnimeCatalog,
  TencentAnimeItem,
  TencentAnimeSettings,
  TencentAvailabilityStatus,
  TencentBoard,
  TencentBoardStatus,
  TencentCategory,
} from "@emby-task-center/contracts/tencent-anime";
import type { AppDatabase } from "@emby-task-center/database/client";
import { createTencentStore } from "./store";
import { createTencentMatchIndex, hydrateTencentEpisodes, matchTencentWork, readTencentInventory } from "./match";
import { tencentAvailability } from "./availability";
import type { TencentInventoryPolicy } from "./inventory-policy";
import { readTencentMovies } from "./movie-inventory";
import { matchTencentMovie } from "./movie-match";
import { selectTencentAutoMovie, resolveTencentAutoMovie } from "./movie-auto";
import { tencentSourceChanged } from "./source-revision";
import { isTencentCompilation } from "./work-version";
import { checkTencentSeriesConflicts } from "./smart-conflicts-adapter";
import { resolveTencentSeriesAnchors } from "./series-autoresolve";
import { tencentWorkInventory } from "./work-inventory";
import { usesTencentPeriods } from "./period-match";

export interface TencentCatalogQuery {
  category?: TencentCategory;
  board?: TencentBoard | "all";
  scope?: "current" | "all";
  status?: TencentAvailabilityStatus | "all";
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface TencentCatalogInventoryState {
  enabled: boolean;
  lastScannedAt: string | null;
  stale: boolean;
}

/**
 * 单个分类的完整在榜/累计作品与匹配结论（不做分页与榜单筛选）。
 * 腾讯页面按请求读取，腾讯系统库成员快照由后台按输入签名变化重建。
 */
export interface TencentCatalogSnapshot {
  category: TencentCategory;
  items: TencentAnimeItem[];
  boards: TencentBoardStatus[];
  settings: TencentAnimeSettings;
  inventory: TencentCatalogInventoryState;
}

export function readTencentCatalogSnapshot(
  database: AppDatabase,
  category: TencentCategory,
  now: number,
  inventoryPolicy?: TencentInventoryPolicy,
  inventoryCache = false,
  sourceRevision?: string,
  boardRevision = sourceRevision,
): TencentCatalogSnapshot {
  const store = createTencentStore(database);
  const settings = store.settings();
  const works = store
    .works()
    .filter(
      (work) =>
        !isTencentCompilation(work.details.title) && work.ranks.some((rank) => (rank.category ?? "anime") === category),
    );
  const inventory = readTencentInventory(database, inventoryPolicy, { episodes: false, cache: inventoryCache, now });
  const index = createTencentMatchIndex(inventory.items, inventory.movies, works, now);
  const autoMovies = works.map((work) => selectTencentAutoMovie(work, index));
  const movieBindings = works.filter((work) => work.binding.targetType === "movie").map((work) => work.binding);
  const targets = [...movieBindings, ...autoMovies.flatMap((decision) => (decision?.target ? [decision.target] : []))];
  const movies = targets.length ? readTencentMovies(database, inventoryPolicy, { targets }) : [];
  const matches = works.map((work, workIndex) =>
    work.binding.targetType === "movie"
      ? matchTencentMovie(work, movies)
      : autoMovies[workIndex]
        ? resolveTencentAutoMovie(autoMovies[workIndex]!, movies)
        : matchTencentWork(work, inventory.items, inventory.movies, index),
  );
  checkTencentSeriesConflicts(works, matches, inventory.items);
  resolveTencentSeriesAnchors(works, matches, inventory.items, index);
  checkTencentSeriesConflicts(works, matches, inventory.items);
  hydrateTencentEpisodes(
    database,
    inventory.items,
    matches
      .filter((match) => match.targetType !== "movie")
      .flatMap(
        (match) =>
          match.sources?.map((source) => source.libraryItemId) ??
          match.segments?.map((segment) => segment.libraryItemId) ??
          (match.libraryItemId ? [match.libraryItemId] : []),
      ),
  );
  const items = works.map((work, workIndex) => {
    const match = matches[workIndex];
    const pendingRevision =
      tencentSourceChanged(sourceRevision, work.sourceRevision) && work.binding.mode !== "ignored";
    const workTargets = new Set(
      match.sources?.map((source) => source.libraryItemId) ??
        match.segments?.map((segment) => segment.libraryItemId) ?? [match.libraryItemId],
    );
    const localInventory =
      !usesTencentPeriods(work) && work.details.episodes.some((episode) => episode.parts?.length)
        ? inventory.items.map((item) =>
            workTargets.has(item.libraryItemId) ? tencentWorkInventory(work, item, now) : item,
          )
        : inventory.items;
    return {
      ...work.details,
      ranks: work.ranks.filter((rank) => (rank.category ?? "anime") === category),
      firstSeenAt: work.firstSeenAt,
      lastSeenAt: work.lastSeenAt,
      detailFetchedAt: work.detailFetchedAt,
      detailError: pendingRevision ? "采集协议已更新，等待重新验证腾讯资料" : work.detailError,
      match,
      availability: pendingRevision
        ? {
            status: "unknown" as const,
            missingEpisodes: [],
            waitingEpisodes: [],
            localEpisodeNumbers: [],
            reason: "采集协议已更新，等待重新验证腾讯资料",
          }
        : tencentAvailability(
            work,
            match,
            localInventory,
            inventory.ready,
            settings,
            now,
            inventoryPolicy?.enabled === false ? "Emby 集成已关闭，暂不判断库存缺失" : undefined,
            movies,
            !inventory.state.stale && inventory.state.enabled && inventory.items.length + inventory.movies.length > 0,
          ),
    };
  });
  const boards = store.boards(category).map((board) =>
    tencentSourceChanged(boardRevision, board.sourceRevision)
      ? {
          ...board,
          count: works.filter((work) =>
            work.ranks.some(
              (rank) => (rank.category ?? "anime") === category && rank.board === board.board && rank.current,
            ),
          ).length,
          error: "采集协议已更新，等待重新验证榜单",
        }
      : {
          ...board,
          count: works.filter((work) =>
            work.ranks.some(
              (rank) => (rank.category ?? "anime") === category && rank.board === board.board && rank.current,
            ),
          ).length,
        },
  );
  return { category, items, boards, settings, inventory: inventory.state };
}

export function readTencentCatalog(
  database: AppDatabase,
  query: TencentCatalogQuery,
  syncing: boolean,
  now: number,
  inventoryPolicy?: TencentInventoryPolicy,
  inventoryCache = false,
  sourceRevision?: string,
  boardRevision = sourceRevision,
): TencentAnimeCatalog {
  const category = query.category ?? "anime";
  const snapshot = readTencentCatalogSnapshot(
    database,
    category,
    now,
    inventoryPolicy,
    inventoryCache,
    sourceRevision,
    boardRevision,
  );
  const items = snapshot.items.filter((item) => {
    const ranks = item.ranks.filter((rank) => !query.board || query.board === "all" || rank.board === query.board);
    return (
      ranks.some((rank) => query.scope === "all" || rank.current) &&
      (!query.status || query.status === "all" || item.availability.status === query.status) &&
      (!query.q || item.title.toLowerCase().includes(query.q.toLowerCase()))
    );
  });
  const rank = (ranks: TencentAnimeItem["ranks"]) =>
    Math.min(
      ...ranks
        .filter((entry) => entry.current && (!query.board || query.board === "all" || entry.board === query.board))
        .map((entry) => entry.rank),
      999999,
    );
  items.sort(
    (a, b) => rank(a.ranks) - rank(b.ranks) || b.lastSeenAt.localeCompare(a.lastSeenAt) || a.id.localeCompare(b.id),
  );
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 24));
  return {
    category,
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    pageSize,
    settings: snapshot.settings,
    syncing,
    boards: snapshot.boards,
    inventory: snapshot.inventory,
  };
}
