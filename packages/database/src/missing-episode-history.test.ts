import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createDatabase } from "./client";
import { applyPostMigrationReconciliation } from "./reconcile";
import { mediaItems } from "./schema";

it("preserves legacy missing episode rows when media items are removed, and skips fresh databases", () => {
  const database = createDatabase(":memory:");
  const { db } = database;
  try {
    const history = () => db.all(sql`SELECT * FROM missing_episode_snapshots ORDER BY media_item_id`);
    expect(db.get(sql`SELECT name FROM sqlite_schema WHERE name = 'missing_episode_snapshots'`)).toBeUndefined();
    const item = db
      .insert(mediaItems)
      .values({ mediaType: "tv", title: "Fixture", createdAt: "2026-01-01", updatedAt: "2026-01-01" })
      .returning({ id: mediaItems.id })
      .get();
    db.run(sql`CREATE TABLE missing_episode_snapshots (
      media_item_id INTEGER PRIMARY KEY REFERENCES media_items(id),
      title TEXT NOT NULL,
      missing_json TEXT NOT NULL DEFAULT '[]',
      scanned_at TEXT NOT NULL,
      retained_field BLOB
    )`);
    db.run(sql`INSERT INTO missing_episode_snapshots VALUES (${item.id}, 'Fixture', '[4]', '2026-01-02', X'1234')`);
    const previous = history();
    expect(() => db.delete(mediaItems).where(eq(mediaItems.id, item.id)).run()).toThrow("FOREIGN KEY");

    applyPostMigrationReconciliation(db);
    expect(history()).toEqual(previous);
    expect(db.all(sql`PRAGMA foreign_key_list(missing_episode_snapshots)`)).toEqual([]);
    db.delete(mediaItems).where(eq(mediaItems.id, item.id)).run();
    applyPostMigrationReconciliation(db);
    expect(history()).toEqual(previous);
    expect(db.all(sql`PRAGMA foreign_key_check`)).toEqual([]);
  } finally {
    database.close();
  }
});
