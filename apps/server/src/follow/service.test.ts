import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FollowWork } from "@emby-task-center/contracts/follow";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { virtualLibraryFollow } from "@emby-task-center/database/schema";
import { eq } from "drizzle-orm";
import { createVirtualLibraryStore } from "../virtual-libraries/store";
import { createFollowService } from "./service";

const item = { itemId: "selected", name: "示例剧", type: "Series", year: 2025, imageTag: null };
const work: FollowWork = {
  key: "tv:103",
  title: "示例剧",
  type: "tv",
  year: 2025,
  overview: null,
  tmdbId: 103,
  tmdbStatus: null,
  match: "matched",
  itemIds: [item.itemId],
  seasons: [
    { seasonNumber: 2, name: "第 2 季", status: "missing", aired: 2, owned: 1, missing: [2], nextEpisode: null },
  ],
  mappings: [{ itemId: item.itemId, itemName: item.name, localSeason: 1, tmdbSeason: null, manual: false }],
  warning: null,
};
type Inspect = Parameters<typeof createFollowService>[0]["inspect"];

describe("virtual library follow state", () => {
  let handle: DatabaseHandle;
  let store: ReturnType<typeof createVirtualLibraryStore>;
  let id: string;
  let inspect: ReturnType<typeof vi.fn<Inspect>>;
  let scope: string;
  let clock: Date;
  let service: ReturnType<typeof createFollowService>;

  beforeEach(() => {
    handle = createDatabase(":memory:");
    store = createVirtualLibraryStore(handle.db);
    id = store.create({ name: "我的追更库" }).id;
    store.addItems(id, [item]);
    inspect = vi.fn<Inspect>().mockResolvedValue({ works: [work] });
    scope = "emby-scope";
    clock = new Date();
    service = createFollowService({
      database: handle.db,
      connectionScope: () => scope,
      inspect,
      pollMs: 10,
      now: () => clock,
    });
  });

  afterEach(async () => {
    service.stop();
    await service.idle();
    handle.close();
  });

  it("persists checked results, restricts ownership and hides a disabled or deleted library", async () => {
    const memberLibrary = createVirtualLibraryStore(handle.db, { ownerMemberId: 7 }).create({ name: "会员的库" });
    expect(() => service.toggle(memberLibrary.id, true)).toThrow("虚拟库不存在");
    expect(service.isEnabled(id)).toBe(false);
    expect(service.list()).toEqual([]);
    service.toggle(id, true);
    expect(service.list()[0]?.state).toBe("queued");
    await service.idle();
    expect(service.list()[0]).toMatchObject({ state: "ready", works: [work] });
    const restarted = createFollowService({ database: handle.db, connectionScope: () => scope, inspect });
    expect(restarted.list()[0]).toMatchObject({ state: "ready", works: [work] });
    restarted.toggle(id, false);
    expect(service.list()).toEqual([]);
    restarted.toggle(id, true);
    await restarted.idle();
    store.remove(id);
    expect(restarted.list()).toEqual([]);
    restarted.stop();
  });

  it("keeps the last snapshot on failure and drops it from view on connection or membership changes", async () => {
    service.toggle(id, true);
    await service.idle();
    inspect.mockRejectedValueOnce(new Error("private/path/credential"));
    service.refresh(id);
    await service.idle();
    expect(inspect.mock.calls.at(-1)?.[0].forceCatalog).toBe(true);
    expect(service.list()[0]).toMatchObject({ state: "error", works: [work] });
    expect(JSON.stringify(service.list())).not.toContain("private/path/credential");
    scope = "new-emby";
    expect(service.list()[0]).toMatchObject({ checkedAt: null, works: [] });
    scope = "emby-scope";
    store.removeItem(id, item.itemId);
    expect(service.list()[0]?.works).toEqual([]);
    service.refresh(id);
    await service.idle();
    expect(service.list()[0]).toMatchObject({ state: "ready", error: null, works: [] });
  });

  it("automatically checks membership changes after enabling background polling", async () => {
    service.start();
    service.toggle(id, true);
    await service.idle();
    const other = { ...item, itemId: "another-season" };
    store.addItems(id, [other]);
    await vi.waitFor(() => expect(inspect.mock.calls.at(-1)?.[0].items).toEqual([item, other]));
    await service.idle();
    expect(inspect.mock.calls.at(-1)?.[0].forceCatalog).toBe(false);
  });

  it("rechecks a snapshot produced by a previous analysis version at service startup", async () => {
    service.toggle(id, true);
    await service.idle();
    handle.db
      .update(virtualLibraryFollow)
      .set({ inventoryKey: "previous-inventory-calculation", nextCheckAt: "2999-01-01T00:00:00.000Z" })
      .where(eq(virtualLibraryFollow.libraryId, id))
      .run();

    service.start();
    await service.idle();

    expect(inspect).toHaveBeenCalledTimes(2);
    expect(service.list()[0]?.works).toEqual([work]);
  });

  it("supersedes an in-flight result and binds season overrides to a specific TMDB identity", async () => {
    service.toggle(id, true);
    await service.idle();
    let release: ((value: Awaited<ReturnType<Inspect>>) => void) | undefined;
    inspect.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    service.refresh(id);
    await vi.waitFor(() => expect(service.list()[0]?.state).toBe("checking"));
    expect(() => service.setMapping(id, { itemId: item.itemId, localSeason: 1, tmdbSeason: 99 })).toThrow(
      "有效 TMDB 季",
    );
    service.setMapping(id, { itemId: item.itemId, localSeason: 1, tmdbSeason: 2 });
    service.setMatch(id, { itemId: item.itemId, tmdbId: 103 });
    release?.({ works: [{ ...work, title: "obsolete" }] });
    await service.idle();
    expect(inspect.mock.calls.at(-1)?.[0].overrides).toMatchObject({
      identity: { [item.itemId]: 103 },
      seasons: { [`${item.itemId}:1`]: { tmdbId: 103, seasonNumber: 2 } },
    });
    expect(service.list()[0]?.works).toEqual([work]);
  });

  it.each([{ episode: true }, { episode: false }])(
    "checks a published Shanghai date after midnight without looping on stale metadata: $episode",
    async ({ episode }) => {
      clock = new Date("2027-03-03T14:00:00Z");
      const airedOn = "2027-03-03";
      inspect.mockResolvedValue({
        works: [
          {
            ...work,
            seasons: [
              {
                ...work.seasons[0]!,
                status: "upcoming",
                premiereDate: episode ? undefined : airedOn,
                nextEpisode: episode ? { number: 1, airDate: airedOn } : null,
              },
            ],
          },
        ],
      });
      const nextCheck = () =>
        handle.db
          .select({ next: virtualLibraryFollow.nextCheckAt })
          .from(virtualLibraryFollow)
          .where(eq(virtualLibraryFollow.libraryId, id))
          .get()?.next;
      service.toggle(id, true);
      await service.idle();
      expect(nextCheck()).toBe("2027-03-03T16:15:00.000Z");

      clock = new Date("2027-03-03T16:15:00Z");
      service.start();
      await service.idle();
      expect(inspect).toHaveBeenCalledTimes(2);
      expect(nextCheck()).toBe("2027-03-03T22:15:00.000Z");
    },
  );

  it("retries only the affected work, retains its verified snapshot, and clears stale on recovery", async () => {
    clock = new Date("2027-03-03T04:00:00Z");
    const other = { ...item, itemId: "stable", name: "另一部作品" };
    const stable = { ...work, key: "tv:104", title: other.name, tmdbId: 104, itemIds: [other.itemId] };
    store.addItems(id, [other]);
    inspect.mockResolvedValueOnce({ works: [work, stable] });
    service.toggle(id, true);
    await service.idle();

    inspect.mockResolvedValueOnce({
      works: [{ ...work, seasons: [], warning: "暂时无法读取" }, stable],
      retrySoon: true,
      retryItemIds: [item.itemId],
    });
    service.refresh(id);
    await service.idle();
    expect(service.list()[0]?.works).toEqual([{ ...work, stale: true }, stable]);

    inspect.mockResolvedValueOnce({ works: [], unavailable: true });
    clock = new Date("2027-03-03T04:15:00Z");
    service.start();
    await service.idle();
    expect(inspect.mock.calls.at(-1)?.[0].items).toEqual([item]);
    expect(service.list()[0]).toMatchObject({ state: "ready", works: [{ ...work, stale: true }, stable] });

    inspect.mockResolvedValueOnce({ works: [work] });
    clock = new Date("2027-03-03T04:30:00Z");
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledTimes(4));
    await service.idle();
    expect(inspect.mock.calls.at(-1)?.[0].items).toEqual([item]);
    expect(service.list()[0]?.works).toEqual([work, stable]);
    const saved = handle.db
      .select({ next: virtualLibraryFollow.nextCheckAt })
      .from(virtualLibraryFollow)
      .where(eq(virtualLibraryFollow.libraryId, id))
      .get();
    expect(saved?.next).toBe("2027-03-03T10:00:00.000Z");
  });

  it("retries the whole library when a targeted check discovers a changed work identity", async () => {
    clock = new Date("2027-03-03T04:00:00Z");
    const other = { ...item, itemId: "stable" };
    const stable = { ...work, key: "tv:104", tmdbId: 104, itemIds: [other.itemId] };
    const shifted = { ...stable, itemIds: [item.itemId] };
    const merged = { ...stable, itemIds: [item.itemId, other.itemId] };
    store.addItems(id, [other]);
    inspect.mockResolvedValueOnce({ works: [work, stable], retryItemIds: [item.itemId] });
    service.toggle(id, true);
    await service.idle();
    inspect.mockResolvedValueOnce({ works: [shifted] }).mockResolvedValueOnce({ works: [merged] });

    clock = new Date("2027-03-03T04:15:00Z");
    service.start();
    await service.idle();
    expect(inspect.mock.calls.slice(1).map(([call]) => call.items)).toEqual([[item], [item, other]]);
    expect(service.list()[0]?.works).toEqual([merged]);
  });

  it("retains the last verified work when a changed Emby inventory triggers a partially failed full check", async () => {
    const other = { ...item, itemId: "stable" };
    const stable = { ...work, key: "tv:104", tmdbId: 104, itemIds: [other.itemId] };
    store.addItems(id, [other]);
    inspect.mockResolvedValueOnce({ works: [work, stable] });
    service.toggle(id, true);
    await service.idle();

    handle.db
      .update(virtualLibraryFollow)
      .set({ inventoryKey: "previous-emby-inventory" })
      .where(eq(virtualLibraryFollow.libraryId, id))
      .run();
    inspect.mockResolvedValueOnce({
      works: [{ ...work, warning: "暂时无法读取", seasons: [] }, stable],
      retryItemIds: [item.itemId],
    });
    service.start();
    await service.idle();
    expect(inspect.mock.calls.at(-1)?.[0].items).toEqual([item, other]);
    expect(service.list()[0]?.works).toEqual([{ ...work, stale: true }, stable]);
  });
});
