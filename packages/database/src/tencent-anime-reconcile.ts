import { sql } from "drizzle-orm";
import type { AppDatabase } from "./client";

/** Additive, idempotent migration; existing inventory and retired task records are untouched. */
export function reconcileTencentAnime(database: AppDatabase) {
  database.run(
    sql`CREATE TABLE IF NOT EXISTS tencent_anime_identity_cache (key TEXT PRIMARY KEY,payload_json TEXT NOT NULL)`,
  );
  database.run(sql`CREATE TABLE IF NOT EXISTS tencent_anime_sync (
    id INTEGER PRIMARY KEY, owner TEXT, lease_until INTEGER,
    epoch INTEGER NOT NULL DEFAULT 0, payload_json TEXT
  )`);
  database.run(
    sql`CREATE TABLE IF NOT EXISTS tencent_anime_settings (id INTEGER PRIMARY KEY, payload_json TEXT NOT NULL)`,
  );
  database.run(sql`CREATE TABLE IF NOT EXISTS tencent_anime_works (id TEXT PRIMARY KEY, payload_json TEXT NOT NULL)`);
  database.run(
    sql`CREATE TABLE IF NOT EXISTS tencent_anime_boards (board TEXT PRIMARY KEY, payload_json TEXT NOT NULL)`,
  );
  // 关联写入版本：首启补一行，后续关联事务只递增 revision；重复对账不改已有值。
  database.run(sql`CREATE TABLE IF NOT EXISTS tencent_anime_match_revision (
    id INTEGER PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
  )`);
  database.run(sql`INSERT OR IGNORE INTO tencent_anime_match_revision (id, revision, updated_at)
    VALUES (1, 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
}
