import { sql } from "drizzle-orm";
import type { AppDatabase } from "./client";

/**
 * 腾讯榜单系统库的增量对账：只新增来源字段、状态与片单快照表，不触碰已有虚拟库、订阅或个人排序。
 * 四个系统库由服务启动时的 ensureInitialized 幂等创建，不在迁移中自动上架或覆盖管理员配置。
 */
export function reconcileTencentSystemLibraries(database: AppDatabase): void {
  const columns = database.all<{ name: string }>(sql`PRAGMA table_info(virtual_libraries)`);
  if (columns.length > 0) {
    const has = (name: string) => columns.some((column) => column.name === name);
    if (!has("source"))
      database.run(sql`ALTER TABLE virtual_libraries ADD COLUMN source TEXT NOT NULL DEFAULT 'local'`);
    if (!has("source_key")) database.run(sql`ALTER TABLE virtual_libraries ADD COLUMN source_key TEXT`);
    if (!has("description")) database.run(sql`ALTER TABLE virtual_libraries ADD COLUMN description TEXT`);
    database.run(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS virtual_libraries_source_key_idx ON virtual_libraries(source_key)`,
    );
  }
  database.run(sql`CREATE TABLE IF NOT EXISTS tencent_system_library_states (
    library_id TEXT PRIMARY KEY NOT NULL REFERENCES virtual_libraries(id) ON DELETE CASCADE,
    source_key TEXT NOT NULL,
    board TEXT NOT NULL,
    input_version TEXT NOT NULL,
    built_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL
  )`);
  database.run(sql`CREATE TABLE IF NOT EXISTS tencent_system_library_entries (
    library_id TEXT NOT NULL REFERENCES virtual_libraries(id) ON DELETE CASCADE,
    cid TEXT NOT NULL,
    position INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    PRIMARY KEY (library_id, cid)
  )`);
  database.run(
    sql`CREATE INDEX IF NOT EXISTS tencent_system_library_entries_position_idx
      ON tencent_system_library_entries(library_id, position)`,
  );
}
