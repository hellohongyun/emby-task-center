import { afterEach, describe, expect, it, vi } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import {
  tencentBoards,
  tencentCategories,
  type TencentBoard,
  type TencentCategory,
  type TencentWorkDetails,
} from "@emby-task-center/contracts/tencent-anime";
import { createTencentAnimeService } from "./service";
import { createTencentStore } from "./store";
import { TencentBoardUnsupportedError } from "./source-errors";

let handle: DatabaseHandle;
afterEach(() => handle?.close());
const details = (id: string, category: TencentCategory): TencentWorkDetails => ({
  id,
  category,
  title: `作品${id}`,
  year: 2026,
  posterUrl: null,
  overview: "",
  tmdbId: null,
  releaseState: "released",
  totalEpisodes: 1,
  episodesComplete: true,
  updateText: "全1集",
  episodes: [{ id: `v${id}`, number: 1, title: "第1集", access: "vip", availableAt: null }],
});
function setup(categories?: readonly TencentCategory[], count = 1) {
  handle = createDatabase(":memory:");
  let clock = Date.parse("2026-11-30T00:00:00Z");
  const source = {
    revision: "6",
    boardRevision: "categories-v1",
    supportedCategories: categories,
    supportsEmptyBoards: tencentBoards,
    fetchBoard: vi.fn(async (_board: TencentBoard, _signal?: AbortSignal, category: TencentCategory = "anime") =>
      Array.from({ length: count }, (_, i) => ({
        id: `${category}${String(i).padStart(3, "0")}`,
        category,
        title: `作品${category}${i}`,
        year: 2026,
        posterUrl: null,
        rank: i + 1,
      })),
    ),
    fetchWork: vi.fn(async (id: string, _signal?: AbortSignal, category: TencentCategory = "anime") =>
      details(id, category),
    ),
  };
  const log = vi.fn();
  const service = createTencentAnimeService({ database: handle.db, source, now: () => clock, log });
  return {
    service,
    source,
    log,
    store: createTencentStore(handle.db),
    advance: (minutes: number) => {
      clock += minutes * 60_000;
    },
  };
}

describe("Tencent five-category scheduling", () => {
  it("keeps legacy injected sources limited to four anime boards", async () => {
    const { service, source } = setup();
    await service.sync();
    expect(source.fetchBoard).toHaveBeenCalledTimes(4);
    expect(source.fetchBoard.mock.calls.every((call) => call[2] === "anime")).toBe(true);
    expect(source.fetchWork).toHaveBeenCalledTimes(1);
    expect(service.catalog().category).toBe("anime");
    expect(service.catalog({ category: "tv" }).total).toBe(0);
  });

  it("publishes twenty independent charts and sends the right category to each detail request", async () => {
    const { service, source, store } = setup(tencentCategories);
    await service.sync();
    expect(source.fetchBoard).toHaveBeenCalledTimes(20);
    expect(source.fetchWork).toHaveBeenCalledTimes(5);
    expect(store.works()).toHaveLength(5);
    for (const category of tencentCategories) {
      const catalog = service.catalog({ category });
      expect(catalog.category).toBe(category);
      expect(catalog.total).toBe(1);
      expect(catalog.items[0].ranks).toHaveLength(4);
      expect(catalog.items[0].ranks.every((rank) => rank.category === category)).toBe(true);
      expect(catalog.boards.every((board) => board.category === category && board.count === 1)).toBe(true);
      expect(
        source.fetchWork.mock.calls.some(([id, , requested]) => id === `${category}000` && requested === category),
      ).toBe(true);
    }
    await service.sync();
    expect(source.fetchBoard).toHaveBeenCalledTimes(20);
    expect(source.fetchWork).toHaveBeenCalledTimes(5);
  });

  it("adds the sixteen new category charts without invalidating recent anime data", async () => {
    const { service, source, store } = setup();
    await service.sync();
    const anime = structuredClone(store.get("anime000")!);
    source.supportedCategories = tencentCategories;
    source.fetchBoard.mockClear();
    source.fetchWork.mockClear();
    await service.sync();
    expect(source.fetchBoard).toHaveBeenCalledTimes(16);
    expect(source.fetchBoard.mock.calls.every((call) => call[2] !== "anime")).toBe(true);
    expect(source.fetchWork).toHaveBeenCalledTimes(4);
    expect(store.get("anime000")).toEqual(anime);
    expect(service.catalog().items[0].ranks).toHaveLength(4);
    expect(service.catalog({ category: "tv" }).total).toBe(1);
  });

  it("deduplicates a shared CID while retaining its memberships across categories", async () => {
    const { service, source, store } = setup(tencentCategories);
    source.fetchBoard.mockImplementation(async (_board, _signal, category = "anime") => [
      { id: "shared001", category, title: "跨榜作品", year: 2026, posterUrl: null, rank: 1 },
    ]);
    await service.sync();
    expect(store.works()).toHaveLength(1);
    expect(source.fetchWork).toHaveBeenCalledTimes(1);
    expect(store.get("shared001")!.ranks).toHaveLength(20);
    for (const category of tencentCategories) expect(service.catalog({ category }).items[0].ranks).toHaveLength(4);
    service.setMatch("shared001", { mode: "ignored", episodeOffset: 0 }, "tv");
    expect(service.catalog().items[0].match.mode).toBe("ignored");
    expect(service.catalog({ category: "tv" }).items[0].match.mode).toBe("ignored");
  });

  it("retains other categories and the failed category's old ranks on isolated source failures", async () => {
    const { service, source, store, advance } = setup(tencentCategories);
    await service.sync();
    const original = source.fetchBoard.getMockImplementation()!;
    source.fetchBoard.mockImplementation(async (board, signal, category = "anime") => {
      if (category === "movie") throw new Error("movie transport failed");
      return original(board, signal, category);
    });
    advance(31);
    await service.sync();
    expect(store.boards("movie").every((board) => board.error?.includes("transport failed"))).toBe(true);
    expect(store.get("movie000")!.ranks.every((rank) => rank.current)).toBe(true);
    expect(store.boards().every((board) => !board.error)).toBe(true);
    expect(store.boards("tv").every((board) => !board.error)).toBe(true);
  });

  it("records official unsupported boards without reporting them as partial network failures and rechecks later", async () => {
    const { service, source, store, log, advance } = setup(tencentCategories);
    const original = source.fetchBoard.getMockImplementation()!;
    source.fetchBoard.mockImplementation(async (board, signal, category = "anime") => {
      if (category === "movie" && board === "rising")
        throw new TencentBoardUnsupportedError("官方电影分类未提供飙升榜");
      return original(board, signal, category);
    });
    await service.sync();
    expect(store.boards("movie").find((board) => board.board === "rising")?.unsupported).toBe(true);
    expect(log.mock.calls.some(([entry]) => entry.event === "tencent_anime_partial_failed")).toBe(false);
    await service.sync();
    expect(source.fetchBoard).toHaveBeenCalledTimes(20);
    advance(31);
    source.fetchBoard.mockImplementation(original);
    await service.sync();
    expect(source.fetchBoard).toHaveBeenCalledTimes(40);
    expect(store.boards("movie").find((board) => board.board === "rising")).toMatchObject({
      unsupported: false,
      error: null,
    });
  });

  it("shares the twenty-four-detail budget among all categories and makes progress next round", async () => {
    const { service, source, advance } = setup(tencentCategories, 30);
    await service.sync();
    expect(source.fetchWork).toHaveBeenCalledTimes(24);
    for (const category of tencentCategories) {
      const count = source.fetchWork.mock.calls.filter((call) => call[2] === category).length;
      expect(count).toBeGreaterThanOrEqual(4);
      expect(count).toBeLessThanOrEqual(5);
    }
    const first = new Set(source.fetchWork.mock.calls.map(([id]) => id));
    advance(1);
    await service.sync();
    expect(source.fetchWork).toHaveBeenCalledTimes(48);
    expect(source.fetchWork.mock.calls.slice(24).every(([id]) => !first.has(id))).toBe(true);
    expect(source.fetchBoard).toHaveBeenCalledTimes(20);
  });
});
