import { blob, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const virtualLibraries = sqliteTable(
  "virtual_libraries",
  {
    id: text("id").primaryKey(),
    ownerMemberId: integer("owner_member_id"),
    ownerAdminId: text("owner_admin_id"),
    published: integer("published", { mode: "boolean" }).notNull().default(false),
    publicationVersion: integer("publication_version").notNull().default(0),
    name: text("name").notNull(),
    collectionType: text("collection_type", { enum: ["movies", "tvshows", "mixed"] })
      .notNull()
      .default("mixed"),
    sortOrder: integer("sort_order").notNull().default(0),
    /** local＝用户/管理员手选成员；tencent＝腾讯榜单系统库，成员由后台自动维护。 */
    source: text("source", { enum: ["local", "tencent"] })
      .notNull()
      .default("local"),
    /** 系统库的稳定业务键（如 tencent:hot）；手选库为 null。 */
    sourceKey: text("source_key"),
    description: text("description"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("virtual_libraries_owner_idx").on(table.ownerMemberId),
    uniqueIndex("virtual_libraries_source_key_idx").on(table.sourceKey),
  ],
);

export const virtualLibraryItems = sqliteTable(
  "virtual_library_items",
  {
    libraryId: text("library_id")
      .notNull()
      .references(() => virtualLibraries.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    name: text("name").notNull(),
    type: text("type").notNull(),
    year: integer("year"),
    imageTag: text("image_tag"),
    tmdbId: text("tmdb_id"),
    position: integer("position").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.libraryId, table.itemId] }),
    index("virtual_library_items_item_idx").on(table.itemId),
  ],
);

export const virtualLibraryPosters = sqliteTable("virtual_library_posters", {
  libraryId: text("library_id")
    .primaryKey()
    .references(() => virtualLibraries.id, { onDelete: "cascade" }),
  content: blob("content", { mode: "buffer" }).notNull(),
  contentType: text("content_type", { enum: ["image/jpeg", "image/png", "image/webp"] }).notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  imageTag: text("image_tag").notNull(),
  updatedAt: text("updated_at").notNull(),
});
