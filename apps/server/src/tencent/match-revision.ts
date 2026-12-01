import { sql } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";

interface RevisionRow {
  revision: number;
}

/** 当前已提交的关联写入版本；0 表示从未修改过关联。 */
export function readTencentMatchRevision(database: AppDatabase): number {
  const row = database.get<RevisionRow>(sql`SELECT revision FROM tencent_anime_match_revision WHERE id=1`);
  return typeof row?.revision === "number" && Number.isFinite(row.revision) ? row.revision : 0;
}

/**
 * 关联事务内调用：只有事务成功提交后版本才对外可见，回滚不会产生失效信号。
 * 返回递增后的版本，便于调用方记录“本次已处理到哪一版”。
 */
export function bumpTencentMatchRevision(database: AppDatabase, at = new Date().toISOString()): number {
  database.run(sql`INSERT INTO tencent_anime_match_revision (id, revision, updated_at) VALUES (1, 1, ${at})
    ON CONFLICT(id) DO UPDATE SET revision = revision + 1, updated_at = ${at}`);
  return readTencentMatchRevision(database);
}
