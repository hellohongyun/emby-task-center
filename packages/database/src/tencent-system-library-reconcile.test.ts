import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { describe, expect, it } from "vitest";
import { schema } from "./schema";
import { reconcileTencentSystemLibraries } from "./tencent-system-library-reconcile";

describe("tencent system library reconciliation", () => {
  it("adds the tencent source columns and snapshot tables without touching existing libraries", () => {
    const sqlite = new BetterSqlite3(":memory:");
    try {
      sqlite.exec(`
        PRAGMA foreign_keys=ON;
        CREATE TABLE virtual_libraries (
          id TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL,collection_type TEXT NOT NULL DEFAULT 'mixed',
          sort_order INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
          owner_member_id INTEGER,owner_admin_id TEXT,published INTEGER NOT NULL DEFAULT 0,
          publication_version INTEGER NOT NULL DEFAULT 0);
        INSERT INTO virtual_libraries (id,name,created_at,updated_at,owner_admin_id,published)
          VALUES ('legacy','旧公共库','c','u','primary-admin',1);
        CREATE TABLE virtual_library_items (
          library_id TEXT NOT NULL,item_id TEXT NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL,
          year INTEGER,image_tag TEXT,tmdb_id TEXT,position INTEGER NOT NULL,PRIMARY KEY (library_id,item_id));
        INSERT INTO virtual_library_items VALUES ('legacy','film-1','旧影片','Movie',2024,NULL,NULL,0);
      `);
      const database = drizzle(sqlite, { schema });
      reconcileTencentSystemLibraries(database);
      reconcileTencentSystemLibraries(database);
      expect(sqlite.prepare("SELECT id,name,source,source_key,description FROM virtual_libraries").all()).toEqual([
        { id: "legacy", name: "旧公共库", source: "local", source_key: null, description: null },
      ]);
      expect(sqlite.prepare("SELECT item_id FROM virtual_library_items").all()).toEqual([{ item_id: "film-1" }]);
      const tables = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .all()
        .map((row) => (row as { name: string }).name);
      expect(tables).toEqual(
        expect.arrayContaining(["tencent_system_library_states", "tencent_system_library_entries"]),
      );
      // 多个手选库的 source_key 均为 NULL，唯一索引不能误伤。
      sqlite
        .prepare(
          "INSERT INTO virtual_libraries (id,name,collection_type,sort_order,created_at,updated_at,source,source_key) VALUES ('second','第二个','mixed',0,'c','u','local',NULL)",
        )
        .run();
      expect(sqlite.prepare("SELECT COUNT(1) n FROM virtual_libraries WHERE source='local'").get()).toEqual({ n: 2 });
    } finally {
      sqlite.close();
    }
  });

  it("enforces source_key uniqueness and cascades snapshot rows with their library", () => {
    const sqlite = new BetterSqlite3(":memory:");
    try {
      sqlite.exec(`
        PRAGMA foreign_keys=ON;
        CREATE TABLE virtual_libraries (id TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL,created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,collection_type TEXT NOT NULL DEFAULT 'mixed',sort_order INTEGER NOT NULL DEFAULT 0);
      `);
      const database = drizzle(sqlite, { schema });
      reconcileTencentSystemLibraries(database);
      const insert =
        "INSERT INTO virtual_libraries (id,name,created_at,updated_at,source,source_key) VALUES (?,?,'c','u','tencent',?)";
      sqlite.prepare(insert).run("tencent-a", "热播", "tencent:hot");
      expect(() => sqlite.prepare(insert).run("tencent-b", "重复", "tencent:hot")).toThrow();
      sqlite
        .prepare(
          "INSERT INTO tencent_system_library_states VALUES ('tencent-a','tencent:hot','hot','sig','2026-01-01',1,'{}')",
        )
        .run();
      sqlite.prepare("INSERT INTO tencent_system_library_entries VALUES ('tencent-a','cid',0,'{}')").run();
      sqlite.prepare("DELETE FROM virtual_libraries WHERE id='tencent-a'").run();
      expect(sqlite.prepare("SELECT COUNT(1) n FROM tencent_system_library_states").get()).toEqual({ n: 0 });
      expect(sqlite.prepare("SELECT COUNT(1) n FROM tencent_system_library_entries").get()).toEqual({ n: 0 });
    } finally {
      sqlite.close();
    }
  });
});
