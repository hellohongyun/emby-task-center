import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import {
  mediaRoots,
  tencentAnimeBoards,
  tencentAnimeSettings,
  tencentAnimeSync,
} from "@emby-task-center/database/schema";
import { readTencentMatchRevision } from "../../tencent/match-revision";

interface BoardSignature {
  board: string;
  lastSuccessAt: string | null;
  unsupported: boolean;
  error: string | null;
  sourceRevision: string | null;
}

/**
 * 便宜且稳定的输入签名：腾讯榜单/分组状态、同步轮次完成时间、已启用媒体库扫描时间、采集设置，
 * 以及关联写入版本（管理员改关联后即使采集暂停、未扫描也会独立触发重建）。
 * 只有签名变化才重建成员快照，避免每次客户端请求或每分钟都做全量匹配。
 */
export function tencentSystemInputSignature(database: AppDatabase): { signature: string; syncing: boolean } {
  const boards: BoardSignature[] = database
    .select({ board: tencentAnimeBoards.board, payload: tencentAnimeBoards.payload })
    .from(tencentAnimeBoards)
    .all()
    .map((row) => {
      try {
        const state = JSON.parse(row.payload) as {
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
    .sort((a, b) => a.board.localeCompare(b.board));
  const sync = database
    .select({ owner: tencentAnimeSync.owner, payload: tencentAnimeSync.payload })
    .from(tencentAnimeSync)
    .where(eq(tencentAnimeSync.id, 1))
    .get();
  let finishedAt: string | null = null;
  let interrupted = false;
  try {
    const payload = sync?.payload ? (JSON.parse(sync.payload) as { finishedAt?: string; interrupted?: boolean }) : {};
    finishedAt = payload.finishedAt ?? null;
    interrupted = !!payload.interrupted;
  } catch {
    /* 损坏的进度只影响重建节流，不影响成员数据。 */
  }
  const roots = database
    .select({
      id: mediaRoots.id,
      enabled: mediaRoots.enabled,
      lastScanStatus: mediaRoots.lastScanStatus,
      lastScannedAt: mediaRoots.lastScannedAt,
    })
    .from(mediaRoots)
    .all()
    .filter((root) => root.enabled)
    .map((root) => ({
      id: root.id,
      status: root.lastScanStatus,
      scannedAt: root.lastScannedAt ?? null,
    }))
    .sort((a, b) => a.id - b.id);
  const settings = database
    .select({ payload: tencentAnimeSettings.payload })
    .from(tencentAnimeSettings)
    .where(eq(tencentAnimeSettings.id, 1))
    .get();
  const signature = createHash("sha256")
    .update(
      JSON.stringify({
        boards,
        sync: { finishedAt, interrupted },
        roots,
        settings: settings?.payload ?? null,
        matchRevision: readTencentMatchRevision(database),
      }),
    )
    .digest("hex");
  return { signature, syncing: !!sync?.owner };
}
