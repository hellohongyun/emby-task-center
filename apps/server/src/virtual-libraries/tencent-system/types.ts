import type {
  TencentAvailabilityStatus,
  TencentBoard,
  TencentCategory,
  TencentWorkDetails,
} from "@emby-task-center/contracts/tencent-anime";
import type {
  TencentSystemCategoryState,
  TencentSystemLibraryKey,
  TencentSystemSyncState,
  TencentSystemWork,
} from "@emby-task-center/contracts/tencent-system-library";

/** 构建成员快照时，从腾讯采集模块读取的单个分类数据。 */
export interface TencentCategorySnapshot {
  category: TencentCategory;
  items: TencentAnimeWork[];
  boards: TencentBoardStatusSnapshot[];
  settings: { boardIntervalMinutes: number };
}

export interface TencentBoardStatusSnapshot {
  board: TencentBoard;
  unsupported?: boolean;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  error: string | null;
}

/** 只依赖采集模块已公开的字段，避免重复解释匹配与缺集口径。 */
export interface TencentAnimeWork {
  id: string;
  title: string;
  year: number | null;
  category?: TencentCategory;
  directoryScope?: { year: number; label: string };
  releaseState: "released" | "upcoming" | "unknown";
  detailError: string | null;
  episodes: TencentWorkDetails["episodes"];
  feature?: TencentWorkDetails["feature"];
  featureVersions?: TencentWorkDetails["featureVersions"];
  totalEpisodes: number | null;
  ranks: Array<{ board: TencentBoard; category?: TencentCategory; rank: number; current: boolean }>;
  match: {
    state: "matched" | "ambiguous" | "unmatched" | "unavailable";
    mode: "auto" | "manual" | "ignored";
    targetType?: "series" | "movie";
    embyItemId: string | null;
    title: string | null;
    season: number | null;
    episodeOffset: number;
    reason: string | null;
    segments?: Array<{ embyItemId?: string | null; title?: string | null; season: number }>;
    sources?: Array<{ embyItemId: string | null; title: string }>;
  };
  availability: {
    status: TencentAvailabilityStatus;
    missingEpisodes: TencentWorkDetails["episodes"];
    waitingEpisodes: TencentWorkDetails["episodes"];
    pendingEpisodes?: TencentWorkDetails["episodes"];
    localEpisodeNumbers: number[];
    reason: string | null;
  };
}

export interface TencentSystemStatePayload {
  key: TencentSystemLibraryKey;
  board: TencentBoard;
  categories: TencentSystemCategoryState[];
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  workCount: number;
  playerEntryCount: number;
  builtAt: string;
  staleAfterMinutes: number;
  error: string | null;
  /** 本次快照已包含的关联写入版本；与当前版本不同说明有待处理修改。 */
  matchRevision: number;
}

export type StoredTencentSystemEntry = TencentSystemWork & { playerItemIds: string[] };

export type SyncStateFacts = Pick<
  TencentSystemStatePayload,
  "categories" | "lastSuccessAt" | "lastAttemptAt" | "error" | "staleAfterMinutes"
>;

export interface TencentSystemBuiltLibrary {
  key: TencentSystemLibraryKey;
  board: TencentBoard;
  state: TencentSystemStatePayload;
  entries: StoredTencentSystemEntry[];
  items: Array<{ itemId: string; name: string; type: string; year: number | null }>;
}

export function syncStateFromFacts(facts: SyncStateFacts, now: number): TencentSystemSyncState {
  const expected = facts.categories.filter((category) => category.supported);
  if (!expected.length || facts.lastSuccessAt === null) return "pending";
  const failed = expected.some((category) => !category.lastSuccessAt || category.error);
  if (failed) return "partial";
  const at = Date.parse(facts.lastSuccessAt);
  if (!Number.isFinite(at) || now - at > facts.staleAfterMinutes * 60_000) return "stale";
  return "ok";
}
