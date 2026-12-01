import { createHash } from "node:crypto";
import BetterSqlite3 from "better-sqlite3";
import {
  tencentBoardLabels,
  tencentCategoryLabels,
  tencentCategories,
} from "@emby-task-center/contracts/tencent-anime";
import {
  tencentSystemLibraryDefinitions,
  tencentSystemCategoryOrder,
  type TencentSystemCategoryState,
  type TencentSystemLibraryKey,
  type TencentSystemWork,
} from "@emby-task-center/contracts/tencent-system-library";
import type { TencentBoard, TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import { startEmbyFixture } from "./real-upstream";

/**
 * 腾讯榜单系统库的浏览器测试夹具。
 *
 * 快照表由服务启动后每分钟重建一次，且只在「输入签名」变化时才重建；签名由腾讯榜单/同步/媒体库根/[采集设置]
 * 共同决定（apps/server/src/virtual-libraries/tencent-system/input-signature.ts）。
 * 因此这里在服务启动前写入 4 个系统库、4 行状态与热播榜 45 条作品，并把 input_version 写成与空输入完全一致
 * 的签名，运行期检查就会跳过重建，浏览器断言才稳定。
 *
 * 隔离上游只做两件事：VirtualFolders 返回空列表（避免启动扫描写入 media_roots 改变签名），以及为可播放作品的
 * 海报请求返回 1x1 PNG（详情列表会为可播放作品请求海报）。
 */

const posterPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGZkAAAAASUVORK5CYII=",
  "base64",
);

export const tencentSystemWorkCount = 45;
export const tencentSystemPlayerEntryCount = 2;
export const tencentSystemHotWorkTitle = "示例剧";

export function tencentSystemLibraryId(key: TencentSystemLibraryKey): string {
  return `tencent-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

export function tencentSystemLibraryName(key: TencentSystemLibraryKey): string {
  return tencentSystemLibraryDefinitions.find((definition) => definition.key === key)!.name;
}

export interface TencentSystemSeed {
  ids: Record<TencentSystemLibraryKey, string>;
  hotId: string;
  hotName: string;
  builtAt: string;
  lastSuccessAt: string;
  inputVersion: string;
  workCount: number;
  playerEntryCount: number;
}

type Database = InstanceType<typeof BetterSqlite3>;
type StoredTencentSystemEntry = TencentSystemWork & { playerItemIds: string[] };

interface TencentSystemStatePayload {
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
}

function supportedFlags(key: TencentSystemLibraryKey): Record<TencentCategory, boolean> {
  const all = { anime: true, tv: true, movie: true, variety: true, documentary: true };
  if (key === "tencent:rising") return { ...all, movie: false, documentary: false };
  if (key === "tencent:upcoming") return { ...all, documentary: false };
  return all;
}

function categoryStates(
  key: TencentSystemLibraryKey,
  counts: Record<TencentCategory, number>,
  lastSuccessAt: string | null,
): TencentSystemCategoryState[] {
  const supported = supportedFlags(key);
  return tencentSystemCategoryOrder.map((category) => ({
    category,
    supported: supported[category],
    lastSuccessAt: supported[category] ? lastSuccessAt : null,
    lastAttemptAt: supported[category] ? lastSuccessAt : null,
    error: null,
    count: supported[category] ? counts[category] : 0,
  }));
}

function statePayload(
  key: TencentSystemLibraryKey,
  options: {
    categories: TencentSystemCategoryState[];
    lastSuccessAt: string | null;
    workCount: number;
    playerEntryCount: number;
    builtAt: string;
  },
): TencentSystemStatePayload {
  return {
    key,
    board: tencentSystemLibraryDefinitions.find((definition) => definition.key === key)!.board,
    categories: options.categories,
    lastSuccessAt: options.lastSuccessAt,
    lastAttemptAt: options.lastSuccessAt,
    workCount: options.workCount,
    playerEntryCount: options.playerEntryCount,
    builtAt: options.builtAt,
    staleAfterMinutes: 90,
    error: null,
  };
}

function baseEntry(
  position: number,
  category: TencentCategory,
  rank: number,
  overrides: Partial<StoredTencentSystemEntry> = {},
): StoredTencentSystemEntry {
  return {
    cid: `e2e-cid-${String(position).padStart(2, "0")}`,
    title: `${tencentCategoryLabels[category]}榜单作品 ${position}`,
    year: 2026,
    category,
    rank,
    ranks: [{ category, rank }],
    playback: "unavailable",
    playbackReason: "对应分季暂无已入库内容",
    targetSeason: null,
    seasonLabel: null,
    directoryScopeLabel: null,
    totalEpisodes: null,
    releasedEpisodes: null,
    missingEpisodeCount: 0,
    waitingEpisodeCount: 0,
    pendingEpisodeCount: 0,
    missingEpisodeLabels: [],
    holdingEpisodeCount: 0,
    mappings: [],
    sourceAvailability: "missing_season",
    playerItemIds: [],
    ...overrides,
  };
}

/** 热播榜 45 部作品：前 4 条覆盖可播放/部分可播放/待核验/暂无可播放内容，其余按分类凑满每类 9 部。 */
function hotEntries(): StoredTencentSystemEntry[] {
  const entries: StoredTencentSystemEntry[] = [];
  const ranks = new Map<TencentCategory, number>();
  function push(position: number, category: TencentCategory, overrides: Partial<StoredTencentSystemEntry> = {}) {
    const rank = (ranks.get(category) ?? 0) + 1;
    ranks.set(category, rank);
    entries.push(baseEntry(position, category, rank, overrides));
  }
  push(0, "anime", {
    cid: "e2e-playable-series",
    title: tencentSystemHotWorkTitle,
    playback: "playable",
    playbackReason: null,
    targetSeason: 5,
    seasonLabel: "第 5 季",
    totalEpisodes: 12,
    releasedEpisodes: 12,
    missingEpisodeCount: 1,
    missingEpisodeLabels: ["第 3 集"],
    holdingEpisodeCount: 11,
    sourceAvailability: "available",
    mappings: [
      {
        embyItemId: "emby-1",
        type: "Series",
        title: tencentSystemHotWorkTitle,
        season: 5,
        seasonLabel: "第 5 季",
        playable: true,
      },
    ],
    playerItemIds: ["emby-1"],
  });
  push(1, "tv", {
    cid: "e2e-partial-series",
    title: "部分可播放剧",
    playback: "partial",
    playbackReason: "部分可播放：已确认 3 集，还有 2 集待入库",
    targetSeason: 1,
    seasonLabel: "第 1 季",
    totalEpisodes: 5,
    releasedEpisodes: 3,
    waitingEpisodeCount: 2,
    holdingEpisodeCount: 3,
    sourceAvailability: "waiting",
    mappings: [
      {
        embyItemId: "emby-2",
        type: "Series",
        title: "部分可播放剧",
        season: 1,
        seasonLabel: "第 1 季",
        playable: true,
      },
    ],
    playerItemIds: ["emby-2"],
  });
  push(2, "movie", {
    cid: "e2e-pending-movie",
    title: "待核验电影",
    playback: "pending",
    playbackReason: "正在自动核验",
    pendingEpisodeCount: 1,
    sourceAvailability: "needs_review",
  });
  push(3, "variety", {
    cid: "e2e-unavailable-variety",
    title: "暂无可播放综艺",
    playback: "unavailable",
    playbackReason: "对应分季暂无已入库内容",
    sourceAvailability: "missing_season",
  });
  const rotated: TencentCategory[] = ["anime", "tv", "movie", "variety"];
  for (let position = 4; position < 36; position += 1) push(position, rotated[(position - 4) % rotated.length]!);
  for (let position = 36; position < tencentSystemWorkCount; position += 1) push(position, "documentary");
  return entries;
}

function categoryCounts(entries: StoredTencentSystemEntry[]): Record<TencentCategory, number> {
  const counts = { anime: 0, tv: 0, movie: 0, variety: 0, documentary: 0 } as Record<TencentCategory, number>;
  for (const entry of entries) for (const rank of entry.ranks) counts[rank.category] += 1;
  return counts;
}

/** 与服务端 tencentSystemInputSignature 完全一致的输入签名（空榜单/空同步/空媒体库根）。 */
function computeInputSignature(database: Database): string {
  const boardRows = database.prepare("SELECT board,payload_json FROM tencent_anime_boards").all() as Array<{
    board: string;
    payload_json: string;
  }>;
  const boards = boardRows
    .map((row) => {
      try {
        const state = JSON.parse(row.payload_json) as {
          lastSuccessAt?: string | null;
          unsupported?: boolean;
          error?: string | null;
          sourceRevision?: string;
        };
        return {
          board: row.board,
          lastSuccessAt: state.lastSuccessAt ?? null,
          unsupported: !!state.unsupported,
          error: state.error ?? null,
          sourceRevision: state.sourceRevision ?? null,
        };
      } catch {
        return {
          board: row.board,
          lastSuccessAt: null,
          unsupported: false,
          error: "invalid_board_payload",
          sourceRevision: null,
        };
      }
    })
    .sort((left, right) => left.board.localeCompare(right.board));
  const sync = database.prepare("SELECT owner,payload_json FROM tencent_anime_sync WHERE id=1").get() as
    { owner: string | null; payload_json: string | null } | undefined;
  let finishedAt: string | null = null;
  let interrupted = false;
  try {
    const payload = sync?.payload_json
      ? (JSON.parse(sync.payload_json) as { finishedAt?: string; interrupted?: boolean })
      : {};
    finishedAt = payload.finishedAt ?? null;
    interrupted = !!payload.interrupted;
  } catch {
    /* 损坏的进度只影响重建节流，与服务端实现保持一致。 */
  }
  const roots = (
    database.prepare("SELECT id,enabled,last_scan_status,last_scanned_at FROM media_roots").all() as Array<{
      id: number;
      enabled: number;
      last_scan_status: string | null;
      last_scanned_at: string | null;
    }>
  )
    .filter((root) => root.enabled)
    .map((root) => ({ id: root.id, status: root.last_scan_status, scannedAt: root.last_scanned_at ?? null }))
    .sort((left, right) => left.id - right.id);
  const settings = database.prepare("SELECT payload_json FROM tencent_anime_settings WHERE id=1").get() as
    { payload_json: string } | undefined;
  return createHash("sha256")
    .update(
      JSON.stringify({
        boards,
        sync: { finishedAt, interrupted },
        roots,
        settings: settings?.payload_json ?? null,
        // 与 input-signature.ts 保持一致：关联写入版本默认 0，服务启动后不会误判为待处理变更。
        matchRevision: 0,
      }),
    )
    .digest("hex");
}

/** 在服务启动前写入系统库/状态/热播榜作品，返回测试需要引用的稳定值。 */
export function seedTencentSystemLibraries(databasePath: string): TencentSystemSeed {
  const database = new BetterSqlite3(databasePath, { fileMustExist: true });
  try {
    const inputVersion = computeInputSignature(database);
    const now = Date.now();
    const builtAt = new Date(now).toISOString();
    const lastSuccessAt = new Date(now - 5 * 60_000).toISOString();
    const entries = hotEntries();
    const counts = categoryCounts(entries);
    const ids = Object.fromEntries(
      tencentSystemLibraryDefinitions.map((definition) => [definition.key, tencentSystemLibraryId(definition.key)]),
    ) as Record<TencentSystemLibraryKey, string>;
    const hotKey: TencentSystemLibraryKey = "tencent:hot";
    const insertLibrary = database.prepare(
      `INSERT INTO virtual_libraries
        (id,owner_member_id,owner_admin_id,published,publication_version,name,collection_type,sort_order,source,source_key,description,created_at,updated_at)
       VALUES (?,NULL,NULL,1,0,?, 'mixed', ?, 'tencent', ?, ?, ?, ?)`,
    );
    const insertState = database.prepare(
      `INSERT INTO tencent_system_library_states
        (library_id,source_key,board,input_version,built_at,revision,payload_json)
       VALUES (?,?,?,?,?,1,?)`,
    );
    const insertEntry = database.prepare(
      "INSERT INTO tencent_system_library_entries (library_id,cid,position,payload_json) VALUES (?,?,?,?)",
    );
    database.transaction(() => {
      for (const [index, definition] of tencentSystemLibraryDefinitions.entries()) {
        insertLibrary.run(
          ids[definition.key],
          definition.name,
          100 + index,
          definition.key,
          definition.description,
          builtAt,
          builtAt,
        );
        const categories = categoryStates(
          definition.key,
          definition.key === hotKey ? counts : { anime: 0, tv: 0, movie: 0, variety: 0, documentary: 0 },
          definition.key === hotKey ? lastSuccessAt : null,
        );
        const payload = statePayload(definition.key, {
          categories,
          lastSuccessAt: definition.key === hotKey ? lastSuccessAt : null,
          workCount: definition.key === hotKey ? entries.length : 0,
          playerEntryCount: definition.key === hotKey ? tencentSystemPlayerEntryCount : 0,
          builtAt,
        });
        insertState.run(
          ids[definition.key],
          definition.key,
          tencentSystemLibraryDefinitions.find((entry) => entry.key === definition.key)!.board,
          inputVersion,
          builtAt,
          JSON.stringify(payload),
        );
      }
      entries.forEach((entry, position) => {
        insertEntry.run(ids[hotKey], entry.cid, position, JSON.stringify(entry));
      });
    })();
    return {
      ids,
      hotId: ids[hotKey],
      hotName: tencentSystemLibraryName(hotKey),
      builtAt,
      lastSuccessAt,
      inputVersion,
      workCount: entries.length,
      playerEntryCount: tencentSystemPlayerEntryCount,
    };
  } finally {
    database.close();
  }
}

/**
 * 隔离 Emby 上游：空库列表让启动扫描不写 media_roots（输入签名保持稳定），并为详情里可播放作品的
 * 海报请求返回合法的 1x1 PNG。其余路径沿用默认的隔离响应，未匹配的请求会记录到 fixture.unexpected。
 */
export function startTencentSystemFixture() {
  return startEmbyFixture({
    handle(request, response, url, path) {
      if (request.method === "GET" && path === "/Library/VirtualFolders") {
        response.writeHead(200, { "content-type": "application/json" }).end("[]");
        return true;
      }
      if (request.method === "GET" && /^\/Items\/[^/]+\/Images\/Primary$/.test(path)) {
        response.writeHead(200, { "content-type": "image/png" }).end(posterPng);
        return true;
      }
      return false;
    },
  });
}

export function tencentSystemCategoryButtonLabel(category: TencentCategory, count: number): string {
  return `${tencentCategoryLabels[category]} ${count}`;
}

export function tencentSystemBoardLabel(board: TencentBoard): string {
  return tencentBoardLabels[board];
}

export const tencentSystemCategories = tencentCategories;
