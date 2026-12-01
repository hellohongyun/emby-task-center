import { and, asc, eq } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import {
  tencentSystemLibraryEntries,
  tencentSystemLibraryStates,
  virtualLibraries,
  virtualLibraryItems,
} from "@emby-task-center/database/schema";
import type { VirtualLibrary } from "@emby-task-center/contracts/virtual-library";
import {
  tencentSystemLibraryDefinitions,
  type TencentSystemLibraryKey,
} from "@emby-task-center/contracts/tencent-system-library";
import { createVirtualLibraryStore } from "../store";
import { tencentSystemLibraryIds } from "./definitions";
import type { StoredTencentSystemEntry, TencentSystemBuiltLibrary, TencentSystemStatePayload } from "./types";

export interface TencentSystemStateRow {
  libraryId: string;
  key: TencentSystemLibraryKey;
  inputVersion: string;
  builtAt: string;
  revision: number;
  state: TencentSystemStatePayload;
}

export function tencentSystemLibraries(database: AppDatabase): VirtualLibrary[] {
  return createVirtualLibraryStore(database, { source: "tencent" })
    .list()
    .filter((library) => library.sourceKey);
}

export function tencentSystemLibrary(database: AppDatabase, id: string): VirtualLibrary | undefined {
  return tencentSystemLibraries(database).find((library) => library.id === id);
}

/**
 * 幂等初始化四个系统库：只补缺失行，不恢复管理员已下架的库，也不覆盖名称、简介或封面。
 */
export function ensureTencentSystemLibraries(database: AppDatabase, now = new Date().toISOString()): void {
  database.transaction(() => {
    for (const [index, definition] of tencentSystemLibraryDefinitions.entries()) {
      const id = tencentSystemLibraryIds.get(definition.key)!;
      const existing = database
        .select({ id: virtualLibraries.id })
        .from(virtualLibraries)
        .where(eq(virtualLibraries.sourceKey, definition.key))
        .get();
      if (existing) continue;
      database
        .insert(virtualLibraries)
        .values({
          id,
          ownerMemberId: null,
          ownerAdminId: null,
          published: true,
          publicationVersion: 0,
          name: definition.name,
          collectionType: "mixed",
          sortOrder: 100 + index,
          source: "tencent",
          sourceKey: definition.key,
          description: definition.description,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: virtualLibraries.id })
        .run();
      const inserted = database
        .select({ id: virtualLibraries.id })
        .from(virtualLibraries)
        .where(eq(virtualLibraries.sourceKey, definition.key))
        .get();
      if (!inserted) throw new Error(`无法初始化腾讯系统库：${definition.key}`);
    }
  });
}

export function readTencentSystemStates(database: AppDatabase): Map<string, TencentSystemStateRow> {
  const rows = database.select().from(tencentSystemLibraryStates).all();
  const result = new Map<string, TencentSystemStateRow>();
  for (const row of rows.flatMap((entry) => {
    try {
      return [{ ...entry, state: JSON.parse(entry.payload) as TencentSystemStatePayload }];
    } catch {
      return [];
    }
  })) {
    result.set(row.libraryId, {
      libraryId: row.libraryId,
      key: row.sourceKey as TencentSystemLibraryKey,
      inputVersion: row.inputVersion,
      builtAt: row.builtAt,
      revision: row.revision,
      state: row.state,
    });
  }
  return result;
}

export function readTencentSystemState(database: AppDatabase, libraryId: string): TencentSystemStateRow | undefined {
  return readTencentSystemStates(database).get(libraryId);
}

export function readTencentSystemEntries(database: AppDatabase, libraryId: string): StoredTencentSystemEntry[] {
  return database
    .select({ payload: tencentSystemLibraryEntries.payload })
    .from(tencentSystemLibraryEntries)
    .where(eq(tencentSystemLibraryEntries.libraryId, libraryId))
    .orderBy(asc(tencentSystemLibraryEntries.position))
    .all()
    .flatMap((row) => {
      try {
        return [JSON.parse(row.payload) as StoredTencentSystemEntry];
      } catch {
        return [];
      }
    });
}

/** 四个库共用一次事务发布，读取方不会看到更新一半的榜单。 */
export function publishTencentSystemSnapshot(
  database: AppDatabase,
  built: TencentSystemBuiltLibrary[],
  inputVersion: string,
  now = new Date().toISOString(),
): void {
  const revisions = new Map(
    database
      .select({ libraryId: tencentSystemLibraryStates.libraryId, revision: tencentSystemLibraryStates.revision })
      .from(tencentSystemLibraryStates)
      .all()
      .map((row) => [row.libraryId, row.revision]),
  );
  database.transaction(() => {
    for (const library of built) {
      const libraryId = tencentSystemLibraryIds.get(library.key)!;
      const payload = { ...library.state, builtAt: now };
      const revision = (revisions.get(libraryId) ?? 0) + 1;
      database
        .insert(tencentSystemLibraryStates)
        .values({
          libraryId,
          sourceKey: library.key,
          board: library.board,
          inputVersion,
          builtAt: now,
          revision,
          payload: JSON.stringify(payload),
        })
        .onConflictDoUpdate({
          target: tencentSystemLibraryStates.libraryId,
          set: {
            inputVersion,
            builtAt: now,
            revision,
            payload: JSON.stringify(payload),
          },
        })
        .run();
      database.delete(tencentSystemLibraryEntries).where(eq(tencentSystemLibraryEntries.libraryId, libraryId)).run();
      database.delete(virtualLibraryItems).where(eq(virtualLibraryItems.libraryId, libraryId)).run();
      library.entries.forEach((entry, position) => {
        database
          .insert(tencentSystemLibraryEntries)
          .values({ libraryId, cid: entry.cid, position, payload: JSON.stringify(entry) })
          .run();
      });
      library.items.forEach((item, position) => {
        database
          .insert(virtualLibraryItems)
          .values({
            libraryId,
            itemId: item.itemId,
            name: item.name,
            type: item.type,
            year: item.year,
            imageTag: null,
            tmdbId: null,
            position,
          })
          .run();
      });
      database.update(virtualLibraries).set({ updatedAt: now }).where(eq(virtualLibraries.id, libraryId)).run();
    }
  });
}

export interface TencentSystemManagementPatch {
  name?: string;
  description?: string | null;
  published?: boolean;
}

/** 管理员可维护名称、简介和上架状态；成员、类型和来源键不受影响。 */
export function updateTencentSystemLibrary(
  database: AppDatabase,
  id: string,
  patch: TencentSystemManagementPatch,
  now = new Date().toISOString(),
): VirtualLibrary | undefined {
  database.transaction(() => {
    const row = database
      .select()
      .from(virtualLibraries)
      .where(and(eq(virtualLibraries.id, id), eq(virtualLibraries.source, "tencent")))
      .get();
    if (!row) return;
    const unpublish = patch.published === false && row.published;
    database
      .update(virtualLibraries)
      .set({
        ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.description === undefined ? {} : { description: patch.description }),
        ...(patch.published === undefined ? {} : { published: patch.published }),
        ...(unpublish ? { publicationVersion: row.publicationVersion + 1 } : {}),
        updatedAt: now,
      })
      .where(eq(virtualLibraries.id, id))
      .run();
  });
  return tencentSystemLibrary(database, id);
}
