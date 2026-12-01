import { saveTencentBinding } from "./mapping";
import type { AppDatabase } from "@emby-task-center/database/client";
import {
  tencentAnimeSettingsSchema,
  type TencentAnimeMatchInput,
  type TencentAnimeSettings,
  type TencentCategory,
} from "@emby-task-center/contracts/tencent-anime";
import type { TencentSource } from "./source";
import { createTencentStore, type StoredWork } from "./store";
import { tencentSourceChanged } from "./source-revision";
import { publicCandidate, readTencentInventory } from "./match";
import { readTencentCatalog, readTencentCatalogSnapshot, type TencentCatalogQuery } from "./catalog";
import { readTencentMovies } from "./movie-inventory";
import { createTencentSyncState } from "./sync-state";
import { tencentDetailDue } from "./sync-policy";
import { isTencentCompilation } from "./work-version";
import { refreshTencentIdentity, tencentIdentityDue } from "./identity-cache";
import type { TencentIdentityProvider } from "./identity-provider";
import { tencentDetailQueue } from "./sync-queue";
import { isTencentBoardUnsupportedError } from "./source-errors";

export interface TencentAnimeServiceOptions {
  database: AppDatabase;
  source: TencentSource;
  now?: () => number;
  inventoryPolicy?: () => { enabled: boolean; maxAgeMs: number };
  inventoryCache?: boolean;
  identityProvider?: TencentIdentityProvider;
  log?: (entry: { event: string; message: string; detail?: string }) => void;
}

export function createTencentAnimeService(options: TencentAnimeServiceOptions) {
  const { database, source } = options;
  const now = options.now ?? Date.now;
  const store = createTencentStore(database);
  const syncState = createTencentSyncState(database, now);
  let stopped = false;
  let pending: Promise<void> | null = null;
  let controller: AbortController | null = null;
  let generation = 0;
  const safe = (error: unknown) =>
    error instanceof Error
      ? error.name === "TimeoutError"
        ? "腾讯数据读取超时，将在后续轮次重试"
        : error.message.slice(0, 180)
      : "腾讯数据读取失败";
  async function round(force: boolean) {
    const settings = store.settings();
    const boardRevision = source.boardRevision ?? source.revision;
    const categories = [...new Set(source.supportedCategories ?? ["anime" as const])];
    const boards = () => categories.flatMap((category) => store.boards(category));
    const eligible = (work: StoredWork) =>
      categories.includes(work.details.category ?? "anime") && !isTencentCompilation(work.details.title);
    if ((!settings.enabled && !force) || stopped) return;
    const boardDue = (last: string | null, revision?: string) =>
      tencentSourceChanged(boardRevision, revision) ||
      !last ||
      now() - Date.parse(last) >= settings.boardIntervalMinutes * 60_000;
    const detailDue = (work: StoredWork) =>
      tencentSourceChanged(source.revision, work.sourceRevision) || tencentDetailDue(work, settings, now());
    const identityDue = () =>
      options.identityProvider && options.inventoryPolicy?.().enabled !== false
        ? tencentIdentityDue(
            database,
            store.works().filter(eligible),
            readTencentInventory(database, undefined, { episodes: false, cache: options.inventoryCache, now: now() })
              .items,
            now(),
          )
        : [];
    if (
      !force &&
      !boards().some((board) => boardDue(board.lastAttemptAt, board.sourceRevision)) &&
      !store.works().some((work) => eligible(work) && detailDue(work)) &&
      !identityDue().length
    )
      return;
    const lease = syncState.claim();
    if (!lease) return;
    const currentGeneration = generation;
    const abort = new AbortController();
    controller = abort;
    const canPublish = () =>
      !stopped &&
      !abort.signal.aborted &&
      currentGeneration === generation &&
      lease.held() &&
      (force || store.settings().enabled);
    const publish = (write: () => void) =>
      database.transaction(
        () => {
          if (!canPublish()) return false;
          write();
          return true;
        },
        { behavior: "immediate" },
      );
    const deadline = setTimeout(() => abort.abort(), 5 * 60_000);
    const heartbeat = setInterval(() => {
      try {
        if (!lease.renew()) abort.abort();
      } catch {
        abort.abort();
      }
    }, 15_000);
    deadline.unref?.();
    heartbeat.unref?.();
    let attemptedBoards = 0;
    let finishedNormally = false;
    try {
      for (const board of boards()) {
        const category = board.category ?? "anime";
        if (!canPublish()) return;
        if (!force && !boardDue(board.lastAttemptAt, board.sourceRevision)) continue;
        const at = new Date(now()).toISOString();
        attemptedBoards++;
        try {
          const entries = await source.fetchBoard(board.board, abort.signal, category);
          if (canPublish()) {
            if (
              (!entries.length && !source.supportsEmptyBoards?.includes(board.board)) ||
              new Set(entries.map((e) => e.id)).size !== entries.length
            )
              throw new Error("腾讯榜单为空或作品身份重复，保留上次数据");
            publish(() => store.boardSuccess(board.board, entries, at, boardRevision, category));
          }
        } catch (error) {
          publish(() =>
            store.boardFailure(
              board.board,
              at,
              safe(error),
              boardRevision,
              category,
              isTencentBoardUnsupportedError(error),
            ),
          );
        }
        lease.update({ processed: attemptedBoards, total: categories.length * 4 });
      }
      const due = tencentDetailQueue(
        store.works().filter((work) => eligible(work) && (force || detailDue(work))),
        categories,
      );
      let processed = 0;
      let failed = 0;
      lease.update({ phase: "details", processed, total: due.length, failed, currentTitle: null });
      for (const work of due) {
        if (!canPublish()) return;
        const at = new Date(now()).toISOString();
        lease.update({ currentTitle: work.details.title });
        try {
          const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(90_000)]);
          const category = work.details.category ?? "anime";
          const details = await source.fetchWork(work.details.id, signal, category);
          if (canPublish()) {
            if (details.id !== work.details.id) throw new Error("腾讯作品身份与请求不符");
            publish(() =>
              store.detailSuccess(work, { ...details, category: details.category ?? category }, at, source.revision),
            );
            if (store.get(work.details.id)?.detailError) failed++;
          }
        } catch (error) {
          if (canPublish()) {
            publish(() => store.detailFailure(work, at, safe(error), source.revision));
            failed++;
          }
        }
        if (canPublish()) lease.update({ processed: ++processed, failed });
      }
      if (canPublish() && options.identityProvider) {
        await refreshTencentIdentity(database, identityDue(), options.identityProvider, now, abort.signal, publish);
      }
      if (canPublish() && (attemptedBoards || due.length)) {
        const errors = boards()
          .filter((board) => board.error && !board.unsupported)
          .map((board) => ({ category: board.category ?? "anime", board: board.board, error: board.error }));
        const detailFailures = store.works().filter((work) => work.detailError).length;
        if (errors.length || detailFailures)
          options.log?.({
            event: "tencent_anime_partial_failed",
            message: "部分腾讯视频数据尚未同步成功，已保留有效记录",
            detail: JSON.stringify({ boards: errors, detailFailures }),
          });
        options.log?.({
          event: "tencent_anime_synced",
          message: "腾讯视频同步轮次完成",
          detail: JSON.stringify({ details: due.length }),
        });
      }
      finishedNormally = true;
    } finally {
      clearInterval(heartbeat);
      clearTimeout(deadline);
      lease.finish(!finishedNormally || !canPublish());
      if (controller === abort) controller = null;
    }
  }
  return {
    get syncing() {
      return pending !== null || syncState.snapshot().syncing;
    },
    catalog(query: TencentCatalogQuery = {}) {
      const status = syncState.snapshot();
      const timestamp = now();
      const policy = options.inventoryPolicy?.();
      return {
        ...readTencentCatalog(
          database,
          query,
          pending !== null || status.syncing,
          timestamp,
          policy ? { ...policy, now: timestamp } : undefined,
          options.inventoryCache,
          source.revision,
          source.boardRevision ?? source.revision,
        ),
        sync: status.sync,
      };
    },
    /** 单个分类的完整快照：腾讯榜单系统库构建成员时复用同一套匹配与库存结论。 */
    catalogSnapshot(category: TencentCategory = "anime") {
      const timestamp = now();
      const policy = options.inventoryPolicy?.();
      return readTencentCatalogSnapshot(
        database,
        category,
        timestamp,
        policy ? { ...policy, now: timestamp } : undefined,
        options.inventoryCache,
        source.revision,
        source.boardRevision ?? source.revision,
      );
    },
    candidates(q = "", mediaType: "tv" | "movie" = "tv") {
      return (
        mediaType === "movie"
          ? readTencentMovies(database)
          : readTencentInventory(database, undefined, { episodes: false, cache: options.inventoryCache }).items
      )
        .filter((item) => !q || item.title.toLowerCase().includes(q.toLowerCase()))
        .slice(0, 50)
        .map(publicCandidate);
    },
    updateSettings(input: TencentAnimeSettings) {
      const settings = tencentAnimeSettingsSchema.parse(input);
      return database.transaction(
        () => {
          if (!settings.enabled) {
            generation++;
            controller?.abort();
            syncState.revoke();
          }
          return store.updateSettings(settings);
        },
        { behavior: "immediate" },
      );
    },
    setMatch(id: string, input: TencentAnimeMatchInput, category?: TencentCategory) {
      if (category && !store.get(id)?.ranks.some((rank) => (rank.category ?? "anime") === category))
        throw new Error("tencent_work_not_found");
      saveTencentBinding(database, id, input);
    },
    sync(input: { force?: boolean } = {}): Promise<void> {
      if (pending) return pending;
      if (stopped) return Promise.resolve();
      pending = round(input.force ?? false)
        .catch((error) => {
          options.log?.({ event: "tencent_anime_sync_failed", message: "腾讯视频同步失败", detail: safe(error) });
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
    stop() {
      stopped = true;
      generation++;
      controller?.abort();
    },
    async close() {
      stopped = true;
      generation++;
      controller?.abort();
      await pending;
    },
  };
}
export type TencentAnimeService = ReturnType<typeof createTencentAnimeService>;
