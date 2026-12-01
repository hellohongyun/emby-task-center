import { applyRootPlan, disableMissingRoots, synchronizeRoots } from "./root-state";
import { itemId, sanitizeItem } from "./scan-items";
import { persistScan, persistScanFailure } from "./scan-persistence";
import { readInventory, readPublicRoot } from "./inventory-reader";
import { createScanWriter } from "./scan-writer";
export { classifyItemMediaType } from "./scan-items";
import { eq } from "drizzle-orm";
import type { RootMediaType } from "@emby-task-center/contracts/media";
import type { AppDatabase } from "@emby-task-center/database/client";
import { mediaRoots } from "@emby-task-center/database/schema";
import { planRootSync, type RootSyncPlan } from "./emby-roots";
import type { ScannedMediaItem, ScanOutput } from "./scan-types";
import { checkedScanResult } from "./scan-result";
import { workflowLog, type WorkflowLog, type WorkflowLogger } from "../logging/workflow-log";

export interface LibraryRootConfig {
  id: string;
  name: string;
  mediaType: RootMediaType;
  path: string;
}
export interface LibraryRoot {
  id: string;
  name: string;
  mediaType: RootMediaType;
  lastScannedAt?: string | null;
  lastScanStatus?: string | null;
}

export interface LibraryScanResult {
  root: LibraryRoot;
  items: ScannedMediaItem[];
}
export interface LibraryInventoryItem extends ScannedMediaItem {
  id: string;
  databaseId?: number;
  sourceTitle?: string;
  sourceYear?: number | null;
  mediaItemId?: number | null;
  recognitionStatus?: string;
  genres?: string[];
  cast?: string[];
  addedAt?: string | null;
}
export interface LibraryInventory {
  root: LibraryRoot;
  items: LibraryInventoryItem[];
}
export type ScanRoot = (path: string, log?: WorkflowLog) => Promise<ScanOutput>;

interface ScanContext {
  trigger?: "manual" | "startup" | "interval" | "automation";
  log?: WorkflowLog;
}

export interface LibraryRootsProvider {
  load(): Promise<readonly LibraryRootConfig[]>;
}

function isRootsProvider(value: readonly LibraryRootConfig[] | LibraryRootsProvider): value is LibraryRootsProvider {
  return typeof (value as LibraryRootsProvider).load === "function";
}

export interface RootRefreshOutcome {
  plan: RootSyncPlan;
  error?: unknown;
}

export interface LibraryService {
  close?(): Promise<void>;
  listRoots(): LibraryRoot[];
  scanRoot(rootId: string, context?: ScanContext): Promise<LibraryScanResult | null>;
  scanEnabledRoots(context?: ScanContext): Promise<void>;
  getInventory(rootId: string): LibraryInventory | null;
  getInventoryPayload(rootId: string): string | null;
  invalidateInventory(rootId?: string): void;
  getItem(rootId: string, itemId: string): LibraryInventoryItem | null;
  rootIdForPath?(containerPath: string): string | null;
  refreshRoots?(): Promise<RootRefreshOutcome>;
}

export function createLibraryService(
  rootsOrProvider: readonly LibraryRootConfig[] | LibraryRootsProvider,
  // 没有给扫描器时给一个"明确失败"的默认值：生产接线必须显式传（Emby 扫描器），
  // 而只读库存的调用方/测试不需要扫描能力。
  scan: ScanRoot = async () => {
    throw new Error("library_scan_not_configured");
  },
  database?: AppDatabase,
  hooks?: {
    onLegacyInventoryRemoved?: (info: { roots: number; rows: number; error?: string }) => void;
    databasePath?: string;
    workerUrl?: URL;
    logger?: WorkflowLogger;
  },
): LibraryService {
  // 由来源驱动时初始为空：启动后先 refreshRoots() 再从 Emby 得到库根。
  let provider: LibraryRootsProvider | null = null;
  let roots: LibraryRootConfig[];
  if (isRootsProvider(rootsOrProvider)) {
    provider = rootsOrProvider;
    roots = [];
  } else {
    roots = [...rootsOrProvider];
  }
  const memory = new Map<string, LibraryInventoryItem[]>();
  const writer =
    database && hooks?.databasePath && hooks.databasePath !== ":memory:"
      ? createScanWriter(hooks.databasePath, hooks.workerUrl)
      : null;
  const scans = new Map<string, { promise: Promise<LibraryScanResult | null>; log?: WorkflowLog }>();

  const inventoryCache = new Map<string, { payload: string; at: number }>();
  const inventoryTtlMs = 5 * 60_000;

  function invalidateInventory(rootId?: string): void {
    if (rootId) inventoryCache.delete(rootId);
    else inventoryCache.clear();
  }

  if (database && roots.length) synchronizeRoots(database, roots);

  function isEnabled(root: LibraryRootConfig): boolean {
    return (
      !database ||
      Boolean(
        database
          .select({ enabled: mediaRoots.enabled })
          .from(mediaRoots)
          .where(eq(mediaRoots.containerPath, root.path))
          .get()?.enabled,
      )
    );
  }

  function readInventoryPayload(rootId: string, root: LibraryRootConfig): string {
    const cached = inventoryCache.get(rootId);
    if (cached && Date.now() - cached.at < inventoryTtlMs) return cached.payload;
    if (!database) return JSON.stringify({ root: readPublicRoot(root), items: memory.get(rootId) ?? [] });
    const payload = JSON.stringify({ root: readPublicRoot(root, database), items: readInventory(database, root) });
    inventoryCache.set(rootId, { payload, at: Date.now() });
    return payload;
  }

  function createScanLog(context?: ScanContext) {
    return context?.log ?? (hooks?.logger && workflowLog(hooks.logger, "library-scan"));
  }

  async function performScan(
    rootId: string,
    log: WorkflowLog | undefined,
    trigger = "manual",
  ): Promise<LibraryScanResult | null> {
    const root = roots.find((candidate) => candidate.id === rootId);
    if (!root) return null;
    const started = Date.now();
    const startedAt = new Date(started).toISOString();
    const context = { rootId, trigger };
    log?.write("info", "library_root_scan_started", `开始扫描「${root.name}」`, context);
    let stage = "读取条目";
    try {
      const batch = checkedScanResult(await scan(root.path, log));
      const sanitized = batch.items.map(sanitizeItem);
      stage = "保存库存";
      log?.write("info", "library_inventory_saving", `「${root.name}」已收集 ${sanitized.length} 条，正在保存库存`, {
        ...context,
        count: sanitized.length,
        complete: batch.complete,
      });
      if (database) {
        if (writer) await writer.persist(root, sanitized, startedAt, batch.complete);
        else persistScan(database, root, sanitized, startedAt, batch.complete);
      } else
        memory.set(
          rootId,
          sanitized.map((item) => ({ ...item, id: itemId(rootId, item.relativePath) })),
        );
      invalidateInventory(rootId);
      log?.write(
        batch.complete ? "info" : "warn",
        "library_root_scan_finished",
        `「${root.name}」${batch.complete ? "扫描完成" : "扫描结果不完整，已保留原库存"}`,
        { ...context, count: sanitized.length, complete: batch.complete },
        Date.now() - started,
      );
      return { root: readPublicRoot(root, database), items: sanitized };
    } catch (error) {
      const code =
        error instanceof Error && /^(emby_[a-z0-9_]+|library_scan_[a-z0-9_]+)$/.test(error.message)
          ? error.message
          : "scan_failed";
      log?.write(
        "error",
        "library_root_scan_failed",
        `「${root.name}」${stage}失败`,
        { ...context, reason: code },
        Date.now() - started,
      );
      if (database) persistScanFailure(database, root, startedAt, error);
      throw error;
    }
  }
  const service: LibraryService = {
    close: async () => {
      await writer?.close();
    },
    listRoots: () => roots.filter(isEnabled).map((root) => readPublicRoot(root, database)),
    scanRoot(rootId, context) {
      const existing = scans.get(rootId);
      if (existing) {
        existing.log?.write("info", "library_scan_reused", "扫描请求已合并到进行中的任务", { rootId });
        return existing.promise;
      }
      const log = createScanLog(context);
      const running = performScan(rootId, log, context?.trigger).finally(() => {
        scans.delete(rootId);
      });
      scans.set(rootId, { promise: running, log });
      return running;
    },
    async scanEnabledRoots(context) {
      const log = createScanLog(context);
      const trigger = context?.trigger ?? "manual";
      const started = Date.now();
      const rootCount = roots.length;
      log?.write("info", "library_scan_batch_started", `开始批量扫描，共 ${rootCount} 个媒体库`, {
        trigger,
        rootCount,
      });
      const failures: unknown[] = [];
      for (const root of roots) {
        try {
          await service.scanRoot(root.id, { trigger, log });
        } catch (error) {
          failures.push(error);
        }
      }
      log?.write(
        failures.length ? "warn" : "info",
        "library_scan_batch_finished",
        `批量扫描结束，完成 ${rootCount - failures.length} 个媒体库，失败 ${failures.length} 个`,
        { trigger, rootCount, failed: failures.length },
        Date.now() - started,
      );
      if (failures.length) throw new AggregateError(failures, `${failures.length} media root scan(s) failed.`);
    },
    getInventory(rootId) {
      const root = roots.find((candidate) => candidate.id === rootId);
      if (!root || !isEnabled(root)) {
        invalidateInventory(rootId);
        return null;
      }
      if (!database) return { root: readPublicRoot(root), items: memory.get(rootId) ?? [] };
      return JSON.parse(readInventoryPayload(rootId, root)) as LibraryInventory;
    },
    getInventoryPayload(rootId) {
      const root = roots.find((candidate) => candidate.id === rootId);
      if (!root || !isEnabled(root)) {
        invalidateInventory(rootId);
        return null;
      }
      return readInventoryPayload(rootId, root);
    },
    invalidateInventory(rootId) {
      invalidateInventory(rootId);
    },
    getItem(rootId, requestedId) {
      return service.getInventory(rootId)?.items.find((item) => item.id === requestedId) ?? null;
    },
    rootIdForPath(containerPath) {
      return roots.find((root) => root.path === containerPath)?.id ?? null;
    },
    async refreshRoots(): Promise<RootRefreshOutcome> {
      if (!provider) return { plan: { added: [], updated: [], removed: [] } };
      let incoming: readonly LibraryRootConfig[];
      try {
        incoming = await provider.load();
      } catch (error) {
        // 拉取失败 ≠ 库被删光：保持现有库根与库存不动，把错误交给调用方提示。
        return { plan: { added: [], updated: [], removed: [] }, error };
      }
      const plan = planRootSync(roots, incoming);
      roots = applyRootPlan(roots, incoming, plan);
      // 库被删：只把数据库行置为停用（保留历史与已扫描记录），不删行。
      if (database) {
        synchronizeRoots(database, roots);
        disableMissingRoots(database, new Set(roots.map((root) => root.path)));
        // 停用库保留库存、分集与扫描历史；重新发现后恢复展示。
      }
      memory.clear();
      return { plan };
    },
  };
  return service;
}
