import type { AppDatabase } from "@emby-task-center/database/client";
import { tencentCategoryLabels, type TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import {
  tencentSystemCategoryOrder,
  type TencentSystemLibraryAdminCatalog,
  type TencentSystemLibraryKey,
  type TencentSystemLibraryUpdateInput,
} from "@emby-task-center/contracts/tencent-system-library";
import { tencentSystemInputSignature } from "./input-signature";
import { buildTencentSystemLibraries } from "./members";
import { readTencentMatchRevision } from "../../tencent/match-revision";
import {
  ensureTencentSystemLibraries,
  publishTencentSystemSnapshot,
  tencentSystemLibrary,
  updateTencentSystemLibrary,
} from "./store";
import { tencentSystemLibraryCatalog } from "./summary";
import type { TencentCategorySnapshot } from "./types";

export interface TencentSystemLibraryServiceOptions {
  database: AppDatabase;
  /** 复用腾讯采集与智能匹配：返回单个分类的完整快照，不做分页/榜单筛选。 */
  readCatalog: (category: TencentCategory) => TencentCategorySnapshot;
  now?: () => number;
  /** 自动重建最小间隔；强制刷新不受限制。 */
  minimumRebuildIntervalMs?: number;
  log?: (entry: { event: string; message: string; detail?: string }) => void;
}

export interface TencentSystemRefreshLibrary {
  key: TencentSystemLibraryKey;
  workCount: number;
  playerEntryCount: number;
}

export interface TencentSystemRefreshResult {
  status: "rebuilt" | "skipped" | "failed";
  builtAt: string | null;
  libraries: TencentSystemRefreshLibrary[];
  error: string | null;
}

export function createTencentSystemLibraryService(options: TencentSystemLibraryServiceOptions) {
  const { database } = options;
  const now = options.now ?? Date.now;
  const minimumRebuildIntervalMs = options.minimumRebuildIntervalMs ?? 5 * 60_000;
  let pending: Promise<TencentSystemRefreshResult> | null = null;
  let queued = false;
  let stopped = false;
  let lastError: string | null = null;
  let lastAttemptAt = 0;

  function ensureInitialized(): void {
    ensureTencentSystemLibraries(database, new Date(now()).toISOString());
  }

  function snapshotLibraries(): TencentSystemRefreshLibrary[] {
    return tencentSystemLibraryCatalog(database, now()).map((entry) => ({
      key: entry.summary.key,
      workCount: entry.summary.workCount,
      playerEntryCount: entry.summary.playerEntryCount,
    }));
  }

  async function run(force: boolean): Promise<TencentSystemRefreshResult> {
    ensureInitialized();
    const signature = tencentSystemInputSignature(database);
    const matchRevision = readTencentMatchRevision(database);
    if (!force) {
      const current = tencentSystemLibraryCatalog(database, now());
      const unchanged =
        current.length === 4 && current.every((entry) => entry.state?.inputVersion === signature.signature);
      if (unchanged) return { status: "skipped", builtAt: null, libraries: snapshotLibraries(), error: null };
      // 关联修改是显式失效信号：不能被自动重建的最小间隔拖到五分钟之后，下一轮调度立即重建。
      const pendingMatchChanges = current.some((entry) => (entry.state?.state.matchRevision ?? 0) !== matchRevision);
      const latestBuild = current
        .map((entry) => entry.summary.builtAt)
        .filter((value): value is string => !!value)
        .map((value) => Date.parse(value))
        .filter(Number.isFinite)
        .sort((a, b) => b - a)[0];
      const time = now();
      if (
        !pendingMatchChanges &&
        ((latestBuild !== undefined && time - latestBuild < minimumRebuildIntervalMs) ||
          (lastAttemptAt !== 0 && time - lastAttemptAt < minimumRebuildIntervalMs))
      )
        return { status: "skipped", builtAt: null, libraries: snapshotLibraries(), error: null };
    }
    lastAttemptAt = now();
    const builtAt = new Date(now()).toISOString();
    try {
      const snapshots: TencentCategorySnapshot[] = [];
      for (const category of tencentSystemCategoryOrder) {
        snapshots.push(options.readCatalog(category));
        // 让出事件循环：单个分类的匹配计算与腾讯页面一次请求同量级，避免长时间阻塞服务。
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      const built = buildTencentSystemLibraries(snapshots, builtAt, matchRevision);
      publishTencentSystemSnapshot(database, built, signature.signature, builtAt);
      lastError = null;
      const libraries = snapshotLibraries();
      options.log?.({
        event: "tencent_system_libraries_rebuilt",
        message: "腾讯榜单系统库成员快照已更新",
        detail: JSON.stringify({ builtAt, libraries }),
      });
      return { status: "rebuilt", builtAt, libraries, error: null };
    } catch (error) {
      lastError = error instanceof Error ? error.message.slice(0, 180) : "腾讯系统库成员更新失败";
      options.log?.({
        event: "tencent_system_libraries_failed",
        message: "腾讯榜单系统库成员更新失败，保留上次有效快照",
        detail: lastError,
      });
      return { status: "failed", builtAt: null, libraries: snapshotLibraries(), error: lastError };
    }
  }

  /** 单飞执行；运行期间的重复触发合并为一次强制重建，并包含在同一个等待链里。 */
  async function drain(force: boolean): Promise<TencentSystemRefreshResult> {
    let current = force;
    for (;;) {
      const result = await run(current);
      if (!queued || stopped) return result;
      queued = false;
      current = true;
    }
  }

  function sync(input: { force?: boolean } = {}): Promise<TencentSystemRefreshResult> {
    if (stopped) return Promise.resolve({ status: "skipped", builtAt: null, libraries: [], error: null });
    if (pending) {
      if (input.force) queued = true;
      return pending;
    }
    const operation = drain(input.force ?? false).finally(() => {
      pending = null;
    });
    pending = operation;
    return operation;
  }

  function adminCatalog(): TencentSystemLibraryAdminCatalog {
    const entries = tencentSystemLibraryCatalog(database, now());
    const builtAt = entries.map((entry) => entry.summary.builtAt).filter((value): value is string => !!value);
    return {
      libraries: entries.map((entry) => ({
        id: entry.library.id,
        key: entry.summary.key,
        name: entry.library.name,
        description: entry.library.description ?? null,
        published: entry.library.published === true,
        posterImageTag: entry.library.posterImageTag ?? null,
        posterAspectRatio: entry.library.posterAspectRatio ?? null,
        summary: entry.summary,
      })),
      syncing: pending !== null,
      lastBuildAt: builtAt.length ? builtAt.sort().at(-1)! : null,
      lastError,
    };
  }

  function update(id: string, patch: TencentSystemLibraryUpdateInput) {
    const library = updateTencentSystemLibrary(database, id, patch, new Date(now()).toISOString());
    if (!library) return undefined;
    return adminCatalog().libraries.find((entry) => entry.id === id);
  }

  function categoryLabel(category: TencentCategory): string {
    return tencentCategoryLabels[category];
  }

  return {
    ensureInitialized,
    sync,
    refresh: () => sync({ force: true }),
    adminCatalog,
    update,
    categoryLabel,
    get syncing() {
      return pending !== null;
    },
    get lastError() {
      return lastError;
    },
    library: (id: string) => tencentSystemLibrary(database, id),
    async close() {
      stopped = true;
      await pending;
    },
  };
}

export type TencentSystemLibraryService = ReturnType<typeof createTencentSystemLibraryService>;
