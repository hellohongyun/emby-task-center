import { sql } from "drizzle-orm";
import type { AppDatabase } from "./client";

export function preserveMissingEpisodeHistory(database: AppDatabase): void {
  database.transaction(
    (tx) => {
      const foreignKeys = tx.all<{ table: string; from: string; to: string }>(
        sql`PRAGMA foreign_key_list(missing_episode_snapshots)`,
      );
      if (!foreignKeys.some((key) => key.table === "media_items" && key.from === "media_item_id" && key.to === "id"))
        return;

      const original = tx.get<{ sql: string }>(
        sql`SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'missing_episode_snapshots'`,
      )?.sql;
      const mediaItemReference =
        /(\bmedia_item_id\s+INTEGER\s+PRIMARY\s+KEY)\s+REFERENCES\s+media_items\s*\(\s*id\s*\)/i;
      if (!original || !mediaItemReference.test(original))
        throw new Error("Unsupported missing episode history schema");

      // Retain all original values and columns after the referenced media item is merged or cleaned up.
      tx.run(sql`ALTER TABLE missing_episode_snapshots RENAME TO missing_episode_snapshots_previous`);
      tx.run(sql.raw(original.replace(mediaItemReference, "$1")));
      tx.run(sql`INSERT INTO missing_episode_snapshots SELECT * FROM missing_episode_snapshots_previous`);
      tx.run(sql`DROP TABLE missing_episode_snapshots_previous`);
    },
    { behavior: "immediate" },
  );
}
