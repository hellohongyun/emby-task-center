import { describe, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import {
  mediaRoots,
  virtualLibraryItems,
  virtualLibrarySubscriptions,
  virtualLibraryUserOrders,
} from "@emby-task-center/database/schema";
import { createVirtualLibraryStore } from "../store";
import { createTencentSystemLibraryService } from "./service";
import { readTencentSystemEntries, readTencentSystemState, tencentSystemLibraries } from "./store";
import { tencentSystemLibraryIds } from "./definitions";
import { bumpTencentMatchRevision, readTencentMatchRevision } from "../../tencent/match-revision";
import { fakeSnapshots, fakeWork } from "./test-support";
import type { TencentCategorySnapshot } from "./types";

function fakeService(database: DatabaseHandle, snapshots: () => TencentCategorySnapshot[]) {
  return createTencentSystemLibraryService({
    database: database.db,
    readCatalog: (category) => snapshots().find((snapshot) => snapshot.category === category)!,
  });
}

const defaultWorks = [
  fakeWork({
    id: "https://v/cid-hot-1",
    title: "热播一",
    ranks: [{ category: "tv", rank: 1 }],
  }),
  fakeWork({
    id: "https://v/cid-hot-2",
    title: "热播二",
    ranks: [{ category: "anime", rank: 1 }],
  }),
];

describe("tencent system library service", () => {
  it("creates the four stable system libraries once and keeps them out of private ownership", () => {
    const database = createDatabase(":memory:");
    try {
      const service = fakeService(database, () => fakeSnapshots(defaultWorks));
      service.ensureInitialized();
      service.ensureInitialized();
      const libraries = tencentSystemLibraries(database.db);
      expect(libraries).toHaveLength(4);
      expect(new Set(libraries.map((library) => library.id))).toEqual(new Set([...tencentSystemLibraryIds.values()]));
      expect(libraries.every((library) => library.source === "tencent" && library.published === true)).toBe(true);
      expect(libraries.every((library) => library.ownerMemberId == null && library.ownerAdminId == null)).toBe(true);
      expect(database.db.select().from(virtualLibrarySubscriptions).all()).toHaveLength(0);
      // 系统库不出现在管理员「我的虚拟库」/会员手选库作用域，手选写接口因此找不到它们。
      expect(createVirtualLibraryStore(database.db).list()).toHaveLength(0);
      expect(createVirtualLibraryStore(database.db, { source: "tencent" }).list()).toHaveLength(4);
    } finally {
      database.close();
    }
  });

  it("publishes player items and web entries in one snapshot and skips unchanged rebuilds", async () => {
    const database = createDatabase(":memory:");
    try {
      const service = fakeService(database, () => fakeSnapshots(defaultWorks));
      const first = await service.sync();
      expect(first.status).toBe("rebuilt");
      const hotId = tencentSystemLibraryIds.get("tencent:hot")!;
      const hot = () => createVirtualLibraryStore(database.db, { all: true }).get(hotId)!;
      expect(hot().itemCount).toBe(2);
      expect(readTencentSystemEntries(database.db, hotId)).toHaveLength(2);
      const second = await service.sync();
      expect(second.status).toBe("skipped");
      const forced = await service.sync({ force: true });
      expect(forced.status).toBe("rebuilt");
    } finally {
      database.close();
    }
  });

  it("keeps the previous snapshot when a rebuild fails", async () => {
    const database = createDatabase(":memory:");
    let fail = false;
    try {
      const service = fakeService(database, () => {
        if (fail) throw new Error("fixture catalog failed");
        return fakeSnapshots(defaultWorks);
      });
      await service.sync();
      const hotId = tencentSystemLibraryIds.get("tencent:hot")!;
      const before = readTencentSystemEntries(database.db, hotId).map((entry) => entry.cid);
      fail = true;
      const result = await service.sync({ force: true });
      expect(result.status).toBe("failed");
      expect(readTencentSystemEntries(database.db, hotId).map((entry) => entry.cid)).toEqual(before);
      expect(service.adminCatalog().lastError).toContain("fixture catalog failed");
      fail = false;
      expect((await service.sync({ force: true })).status).toBe("rebuilt");
      expect(service.adminCatalog().lastError).toBeNull();
    } finally {
      database.close();
    }
  });

  it("drops removed board members without touching history, subscriptions or personal order", async () => {
    const database = createDatabase(":memory:");
    let works = defaultWorks;
    try {
      const service = fakeService(database, () => fakeSnapshots(works));
      await service.sync();
      const hotId = tencentSystemLibraryIds.get("tencent:hot")!;
      const library = createVirtualLibraryStore(database.db, { all: true }).get(hotId)!;
      database.db
        .insert(virtualLibrarySubscriptions)
        .values({
          subscriberId: "member:1",
          libraryId: hotId,
          publicationVersion: library.publicationVersion ?? 0,
          enabled: true,
          updatedAt: new Date().toISOString(),
        })
        .run();
      database.db
        .insert(virtualLibraryUserOrders)
        .values({
          upstream: "http://emby.local",
          userId: "member",
          order: [hotId],
          updatedAt: new Date().toISOString(),
        })
        .run();
      works = [defaultWorks[0]!];
      await service.sync({ force: true });
      expect(readTencentSystemEntries(database.db, hotId)).toHaveLength(1);
      expect(database.db.select().from(virtualLibrarySubscriptions).all()).toHaveLength(1);
      expect(database.db.select().from(virtualLibraryUserOrders).all()).toHaveLength(1);
      expect(database.db.select().from(virtualLibraryItems).all()).toHaveLength(1);
    } finally {
      database.close();
    }
  });

  it("keeps administrator name, description and unpublish state across restarts", async () => {
    const database = createDatabase(":memory:");
    try {
      const service = fakeService(database, () => fakeSnapshots(defaultWorks));
      service.ensureInitialized();
      const hotId = tencentSystemLibraryIds.get("tencent:hot")!;
      service.update(hotId, { name: "自定义热播", description: "自定义简介" });
      service.update(hotId, { published: false });
      createVirtualLibraryStore(database.db, { source: "tencent" }).setPoster(
        hotId,
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l7sAAAAASUVORK5CYII=",
          "base64",
        ),
        "image/png",
      );
      const restarted = fakeService(database, () => fakeSnapshots(defaultWorks));
      restarted.ensureInitialized();
      const library = createVirtualLibraryStore(database.db, { all: true }).get(hotId)!;
      expect(library.name).toBe("自定义热播");
      expect(library.description).toBe("自定义简介");
      expect(library.published).toBe(false);
      expect(library.publicationVersion).toBe(1);
      expect(library.posterImageTag).not.toBeNull();
    } finally {
      database.close();
    }
  });
});

describe("tencent system library match-change invalidation", () => {
  const hotId = tencentSystemLibraryIds.get("tencent:hot")!;
  function build(
    database: DatabaseHandle,
    snapshots: () => TencentCategorySnapshot[],
    minimumRebuildIntervalMs = 3_600_000,
  ) {
    return createTencentSystemLibraryService({
      database: database.db,
      readCatalog: (category) => snapshots().find((snapshot) => snapshot.category === category)!,
      minimumRebuildIntervalMs,
    });
  }
  it("rebuilds on the next cycle after a committed match change even inside the normal throttle", async () => {
    const database = createDatabase(":memory:");
    try {
      let works = defaultWorks;
      const service = build(database, () => fakeSnapshots(works));
      expect((await service.sync()).status).toBe("rebuilt");
      expect((await service.sync()).status).toBe("skipped");
      // 模拟管理员改关联：只有版本递增（关联数据本身无法在本测试注入真实匹配数据）。
      works = [defaultWorks[1]!];
      expect(bumpTencentMatchRevision(database.db)).toBe(1);
      // 普通五分钟最小间隔仍然很大（1 小时），但待处理的关联变更必须立即重建。
      const rebuilt = await service.sync();
      expect(rebuilt.status).toBe("rebuilt");
      expect(readTencentSystemEntries(database.db, hotId)).toHaveLength(1);
      expect((await service.sync()).status).toBe("skipped");
    } finally {
      database.close();
    }
  });

  it("keeps ordinary input changes behind the minimum rebuild interval", async () => {
    const database = createDatabase(":memory:");
    try {
      const service = build(database, () => fakeSnapshots(defaultWorks));
      await service.sync();
      const now = new Date().toISOString();
      database.db
        .insert(mediaRoots)
        .values({
          name: "扫描变化库",
          mediaType: "tv",
          containerPath: "emby:scan-change",
          enabled: true,
          lastScanStatus: "completed",
          lastScannedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      expect((await service.sync()).status).toBe("skipped");
    } finally {
      database.close();
    }
  });

  it("keeps the pending revision after a failed rebuild and retries on the next cycle", async () => {
    const database = createDatabase(":memory:");
    let fail = false;
    let works = defaultWorks;
    try {
      const service = build(database, () => {
        if (fail) throw new Error("fixture catalog failed");
        return fakeSnapshots(works);
      });
      await service.sync();
      bumpTencentMatchRevision(database.db);
      works = [defaultWorks[0]!];
      fail = true;
      expect((await service.sync()).status).toBe("failed");
      expect(readTencentSystemEntries(database.db, hotId)).toHaveLength(2);
      fail = false;
      const retried = await service.sync();
      expect(retried.status).toBe("rebuilt");
      expect(readTencentSystemEntries(database.db, hotId)).toHaveLength(1);
    } finally {
      database.close();
    }
  });

  it("does not lose an edit that arrives while a rebuild is running", async () => {
    const database = createDatabase(":memory:");
    let works = defaultWorks;
    let armed = false;
    try {
      const service = createTencentSystemLibraryService({
        database: database.db,
        readCatalog: (category) => {
          if (armed && category === "tv") {
            armed = false;
            works = [defaultWorks[0]!];
            bumpTencentMatchRevision(database.db);
          }
          return fakeSnapshots(works).find((snapshot) => snapshot.category === category)!;
        },
        minimumRebuildIntervalMs: 3_600_000,
      });
      await service.sync();
      bumpTencentMatchRevision(database.db);
      armed = true;
      const first = await service.sync();
      expect(first.status).toBe("rebuilt");
      // 构建期间的新修改没有被标记为已处理：下一轮继续重建。
      const persisted = readTencentSystemState(database.db, hotId)!;
      expect(persisted.state.matchRevision).toBeLessThan(readTencentMatchRevision(database.db));
      const second = await service.sync();
      expect(second.status).toBe("rebuilt");
      expect(readTencentSystemEntries(database.db, hotId)).toHaveLength(1);
      expect((await service.sync()).status).toBe("skipped");
    } finally {
      database.close();
    }
  });

  it("continues an unprocessed match change after restart", async () => {
    const database = createDatabase(":memory:");
    try {
      const first = build(database, () => fakeSnapshots(defaultWorks));
      await first.sync();
      bumpTencentMatchRevision(database.db);
      await first.close();
      const restarted = build(database, () => fakeSnapshots(defaultWorks));
      expect((await restarted.sync()).status).toBe("rebuilt");
      expect((await restarted.sync()).status).toBe("skipped");
    } finally {
      database.close();
    }
  });
});
