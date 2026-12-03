import { blob, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
    /** 仅使用 local 记录，保留来源列以识别历史系统库。 */
    source: text("source").notNull().default("local"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("virtual_libraries_owner_idx").on(table.ownerMemberId)],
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

export const virtualLibraryFollow = sqliteTable("virtual_library_follow", {
  libraryId: text("library_id")
    .primaryKey()
    .references(() => virtualLibraries.id, { onDelete: "cascade" }),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  revision: integer("revision").notNull().default(0),
  overrides: text("overrides_json").notNull().default("{}"),
  works: text("works_json").notNull().default("[]"),
  resultScope: text("result_scope"),
  inventoryKey: text("inventory_key"),
  checkedAt: text("checked_at"),
  nextCheckAt: text("next_check_at"),
  error: text("error"),
});
