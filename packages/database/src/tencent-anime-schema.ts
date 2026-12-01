import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const tencentAnimeSettings = sqliteTable("tencent_anime_settings", {
  id: integer("id").primaryKey(),
  payload: text("payload_json").notNull(),
});
export const tencentAnimeSync = sqliteTable("tencent_anime_sync", {
  id: integer("id").primaryKey(),
  owner: text("owner"),
  leaseUntil: integer("lease_until"),
  epoch: integer("epoch").notNull().default(0),
  payload: text("payload_json"),
});
export const tencentAnimeWorks = sqliteTable("tencent_anime_works", {
  id: text("id").primaryKey(),
  payload: text("payload_json").notNull(),
});
export const tencentAnimeBoards = sqliteTable("tencent_anime_boards", {
  board: text("board").primaryKey(),
  payload: text("payload_json").notNull(),
});
export const tencentAnimeIdentityCache = sqliteTable("tencent_anime_identity_cache", {
  key: text("key").primaryKey(),
  payload: text("payload_json").notNull(),
});
/**
 * 关联写入的单行版本号：只有会改变匹配结果的绑定事务在提交时递增。
 * 腾讯榜单系统库把它纳入输入签名，从而在采集暂停时也能独立触发成员重建；
 * 同时让「重建期间再次修改」和「重启后未处理修改」有可持久化的待处理依据。
 */
export const tencentAnimeMatchRevision = sqliteTable("tencent_anime_match_revision", {
  id: integer("id").primaryKey(),
  revision: integer("revision").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});
