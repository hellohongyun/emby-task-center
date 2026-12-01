import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { tencentAnimeBoards } from "@emby-task-center/database/schema";
import type { TencentBoardEntry, TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import { createTencentStore } from "./store";
import { readTencentCatalog } from "./catalog";

let database: DatabaseHandle;
afterEach(() => database?.close());
const at = "2026-11-30T00:00:00.000Z";
const later = "2026-11-30T01:00:00.000Z";
const entry = (id: string, rank = 1, category?: TencentCategory): TencentBoardEntry => ({
  id,
  title: `作品${id}`,
  year: 2026,
  posterUrl: null,
  rank,
  category,
});
function setup() {
  database = createDatabase(":memory:");
  return createTencentStore(database.db);
}

describe("Tencent category-scoped board persistence", () => {
  it("keeps legacy anime keys and untagged JSON readable while adding other categories", () => {
    const store = setup();
    store.boardSuccess("hot", [entry("shared001", 5)], at, "old");
    const legacy = store.get("shared001")!;
    delete legacy.details.category;
    legacy.ranks.forEach((rank) => delete rank.category);
    store.write(legacy);
    database.db.delete(tencentAnimeBoards).run();
    database.db
      .insert(tencentAnimeBoards)
      .values({
        board: "hot",
        payload: JSON.stringify({
          board: "hot",
          lastAttemptAt: at,
          lastSuccessAt: at,
          error: null,
          count: 1,
          sourceRevision: "old",
        }),
      })
      .run();
    store.boardSuccess("hot", [entry("shared001", 2, "tv")], later, "new", "tv");
    expect(
      database.db
        .select()
        .from(tencentAnimeBoards)
        .all()
        .map((row) => row.board)
        .sort(),
    ).toEqual(["hot", "tv:hot"]);
    expect(store.boards().find((board) => board.board === "hot")?.sourceRevision).toBe("old");
    expect(store.boards("tv").find((board) => board.board === "hot")?.sourceRevision).toBe("new");
    expect(store.works()).toHaveLength(1);
    expect(store.get("shared001")!.ranks.map((rank) => [rank.category ?? "anime", rank.rank])).toEqual([
      ["anime", 5],
      ["tv", 2],
    ]);
    expect(readTencentCatalog(database.db, {}, false, Date.parse(later)).items[0].ranks).toHaveLength(1);
    expect(readTencentCatalog(database.db, { category: "tv" }, false, Date.parse(later)).items[0].ranks).toHaveLength(
      1,
    );
  });

  it("updates rank movement and membership only within the selected category", () => {
    const store = setup();
    store.boardSuccess("hot", [entry("shared001", 7)], at);
    store.boardSuccess("hot", [entry("shared001", 3, "tv")], at, "v1", "tv");
    store.boardSuccess("hot", [entry("shared001", 1, "tv")], later, "v1", "tv");
    expect(store.get("shared001")!.ranks.find((rank) => rank.category === "tv")).toMatchObject({
      rank: 1,
      previousRank: 3,
      current: true,
    });
    expect(store.get("shared001")!.ranks.find((rank) => (rank.category ?? "anime") === "anime")).toMatchObject({
      rank: 7,
      previousRank: null,
      current: true,
    });
    store.boardSuccess("hot", [], later, "v1", "tv");
    expect(readTencentCatalog(database.db, { category: "tv" }, false, Date.parse(later)).total).toBe(0);
    expect(readTencentCatalog(database.db, { category: "tv", scope: "all" }, false, Date.parse(later)).total).toBe(1);
    expect(readTencentCatalog(database.db, {}, false, Date.parse(later)).total).toBe(1);
    expect(store.get("shared001")!.details.category).toBe("anime");
  });

  it("isolates failures and unsupported capability and clears unsupported on later success", () => {
    const store = setup();
    store.boardSuccess("rising", [entry("anime001")], at, "v1");
    store.boardFailure("rising", later, "official movie category has no rising chart", "v2", "movie", true);
    expect(store.boards().find((board) => board.board === "rising")?.error).toBeNull();
    expect(store.boards("movie").find((board) => board.board === "rising")).toMatchObject({
      category: "movie",
      unsupported: true,
      lastAttemptAt: later,
      sourceRevision: "v2",
    });
    store.boardSuccess("rising", [entry("movie001", 1, "movie")], later, "v3", "movie");
    expect(store.boards("movie").find((board) => board.board === "rising")).toMatchObject({
      unsupported: false,
      error: null,
      count: 1,
    });
    expect(store.boards().find((board) => board.board === "rising")?.count).toBe(1);
  });

  it("sorts and counts using category-local ranks rather than another category's better position", () => {
    const store = setup();
    store.boardSuccess("hot", [entry("shared001", 1), entry("other001", 2)], at);
    store.boardSuccess("hot", [entry("other001", 1, "tv"), entry("shared001", 9, "tv")], at, "v1", "tv");
    const result = readTencentCatalog(database.db, { category: "tv", board: "hot" }, false, Date.parse(at));
    expect(result.category).toBe("tv");
    expect(result.items.map((work) => work.id)).toEqual(["other001", "shared001"]);
    expect(result.items.every((work) => work.ranks.every((rank) => rank.category === "tv"))).toBe(true);
    expect(result.boards.find((board) => board.board === "hot")?.count).toBe(2);
    expect(readTencentCatalog(database.db, { category: "documentary" }, false, Date.parse(at)).total).toBe(0);
  });
});
