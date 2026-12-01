import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { tencentBoards, type TencentBoardEntry } from "@emby-task-center/contracts/tencent-anime";
import { createTencentStore } from "./store";
import { readTencentCatalog } from "./catalog";

let database: DatabaseHandle;
const at = "2026-11-30T00:00:00.000Z";
const later = "2026-11-30T01:00:00.000Z";
const entry = (id: string, rank = 1): TencentBoardEntry => ({
  id,
  title: `作品${id}`,
  rank,
  year: 2026,
  posterUrl: null,
});
afterEach(() => database?.close());
function setup() {
  database = createDatabase(":memory:");
  return createTencentStore(database.db);
}

describe("Tencent independent board publication", () => {
  it("treats re-entry as new membership rather than a movement from an older archived rank", () => {
    const store = setup();
    store.boardSuccess("hot", [entry("anime001", 5), entry("anime002", 8)], at);
    store.boardSuccess("search", [entry("anime002", 2)], at);
    store.boardSuccess("hot", [entry("anime001", 1)], later);
    store.boardSuccess("hot", [entry("anime002", 3)], "2026-11-30T02:00:00.000Z");
    expect(store.get("anime002")?.ranks.find((rank) => rank.board === "hot")).toMatchObject({
      rank: 3,
      previousRank: null,
      current: true,
    });
    expect(store.get("anime002")?.ranks.find((rank) => rank.board === "search")).toMatchObject({
      rank: 2,
      previousRank: null,
      current: true,
      seenAt: at,
    });
    expect(store.get("anime002")?.firstSeenAt).toBe(at);
  });
  it("unions the same CID across four boards without duplicating the stored work or its metadata", () => {
    const store = setup();
    for (const [index, board] of tencentBoards.entries()) store.boardSuccess(board, [entry("anime001", index + 1)], at);
    const saved = createTencentStore(database.db);
    expect(saved.works()).toHaveLength(1);
    expect(saved.get("anime001")?.ranks).toHaveLength(4);
    expect(saved.boards().map((board) => [board.board, board.count, board.lastSuccessAt])).toEqual(
      tencentBoards.map((board) => [board, 1, at]),
    );
    expect(readTencentCatalog(database.db, { board: "all", scope: "current" }, false, Date.parse(at)).total).toBe(1);
  });
  it("updates one board's rank while preserving other boards and accurate previous-snapshot movement", () => {
    const store = setup();
    store.boardSuccess("hot", [entry("anime001", 5), entry("anime002", 8)], at);
    store.boardSuccess("search", [entry("anime001", 2)], at);
    store.boardSuccess("hot", [entry("anime001", 1)], later);
    expect(store.get("anime001")?.ranks.find((rank) => rank.board === "hot")).toMatchObject({
      rank: 1,
      previousRank: 5,
      current: true,
    });
    expect(store.get("anime001")?.ranks.find((rank) => rank.board === "search")).toMatchObject({
      rank: 2,
      previousRank: null,
      current: true,
      seenAt: at,
    });
    expect(store.get("anime002")?.ranks[0]).toMatchObject({ rank: 8, current: false });
    expect(readTencentCatalog(database.db, { board: "hot", scope: "current" }, false, Date.parse(later)).total).toBe(1);
    expect(readTencentCatalog(database.db, { board: "hot", scope: "all" }, false, Date.parse(later)).total).toBe(2);
  });
  it("publishes a valid empty board without removing history or membership in another board", () => {
    const store = setup();
    store.boardSuccess("rising", [entry("anime001")], at);
    store.boardSuccess("search", [entry("anime001")], at);
    store.boardSuccess("rising", [], later);
    expect(store.get("anime001")?.ranks.find((rank) => rank.board === "rising")?.current).toBe(false);
    expect(store.get("anime001")?.ranks.find((rank) => rank.board === "search")?.current).toBe(true);
    expect(store.boards().find((board) => board.board === "rising")).toMatchObject({
      count: 0,
      error: null,
      lastSuccessAt: later,
    });
    expect(
      readTencentCatalog(database.db, { board: "rising", scope: "current" }, false, Date.parse(later)).items,
    ).toEqual([]);
    expect(readTencentCatalog(database.db, { board: "rising", scope: "all" }, false, Date.parse(later)).total).toBe(1);
  });
  it("rejects duplicate-CID pages before any mutation rather than fabricating ranking movement", () => {
    const store = setup();
    store.boardSuccess("hot", [entry("anime001", 5)], at);
    const before = store.works();
    expect(() =>
      store.boardSuccess("hot", [entry("anime002", 1), entry("anime001", 2), entry("anime001", 3)], later),
    ).toThrow("重复作品身份");
    expect(store.works()).toEqual(before);
    expect(store.boards().find((board) => board.board === "hot")?.lastSuccessAt).toBe(at);
    store.boardFailure("hot", later, "重复作品身份");
    expect(store.get("anime001")?.ranks[0]).toMatchObject({ rank: 5, previousRank: null, current: true });
    expect(store.boards().find((board) => board.board === "hot")).toMatchObject({
      count: 1,
      error: "重复作品身份",
      lastSuccessAt: at,
      lastAttemptAt: later,
    });
  });
  it("rejects invalid rank frames and keeps a stable complete final page after independent updates", () => {
    const store = setup();
    store.boardSuccess(
      "upcoming",
      Array.from({ length: 25 }, (_, i) => entry(`anime${String(i + 1).padStart(3, "0")}`, i + 1)),
      at,
    );
    expect(() => store.boardSuccess("upcoming", [entry("anime001", 0)], later)).toThrow("排名无效");
    const final = readTencentCatalog(database.db, { board: "upcoming", page: 2, pageSize: 24 }, false, Date.parse(at));
    expect(final.total).toBe(25);
    expect(final.items.map((item) => item.id)).toEqual(["anime025"]);
    store.boardSuccess("hot", [entry("anime025", 1)], later);
    expect(
      readTencentCatalog(database.db, { board: "upcoming", page: 2, pageSize: 24 }, false, Date.parse(later)).items.map(
        (item) => item.id,
      ),
    ).toEqual(["anime025"]);
  });
});
