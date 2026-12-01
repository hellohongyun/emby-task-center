import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { virtualLibraries } from "./virtual-libraries-schema";

/**
 * 腾讯榜单系统库快照状态：每个系统库一行。
 * 成员快照原子发布在本表的 payload 与 entries 表中，供播放器与市场详情读取。
 */
export const tencentSystemLibraryStates = sqliteTable("tencent_system_library_states", {
  libraryId: text("library_id")
    .primaryKey()
    .references(() => virtualLibraries.id, { onDelete: "cascade" }),
  sourceKey: text("source_key").notNull(),
  board: text("board").notNull(),
  /** 最近一次构建使用的输入签名，用于避免无变化的重复重建。 */
  inputVersion: text("input_version").notNull(),
  builtAt: text("built_at").notNull(),
  revision: integer("revision").notNull().default(0),
  payload: text("payload_json").notNull(),
});

/**
 * 腾讯榜单系统库的网页片单快照：一个腾讯作品一行，保留全部来源分类、名次与映射关系。
 * 播放器可播放条目另行写入 virtual_library_items，二者在同一事务内发布。
 */
export const tencentSystemLibraryEntries = sqliteTable(
  "tencent_system_library_entries",
  {
    libraryId: text("library_id")
      .notNull()
      .references(() => virtualLibraries.id, { onDelete: "cascade" }),
    cid: text("cid").notNull(),
    position: integer("position").notNull(),
    payload: text("payload_json").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.libraryId, table.cid] }),
    index("tencent_system_library_entries_position_idx").on(table.libraryId, table.position),
  ],
);
