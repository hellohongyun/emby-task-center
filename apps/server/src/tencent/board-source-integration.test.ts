import { afterEach, describe, expect, it, vi } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryEpisodes, libraryItems, mediaRoots } from "@emby-task-center/database/schema";
import type { TencentBoard, TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { createTencentAnimeService } from "./service";
import { createTencentStore } from "./store";

const handles: DatabaseHandle[] = [];
afterEach(() => handles.splice(0).forEach((handle) => handle.close()));

const details: TencentWorkDetails = {
  id: "boardupgrade001",
  title: "独立榜单协议动画",
  year: 2026,
  posterUrl: null,
  overview: "有效详情不能因榜单升级丢失",
  tmdbId: null,
  releaseState: "released",
  totalEpisodes: 1,
  episodesComplete: true,
  updateText: "全1集",
  episodes: [{ id: "video001", title: "第1集", number: 1, access: "paid", availableAt: null }],
};

function setup() {
  const handle = createDatabase(":memory:");
  handles.push(handle);
  const database = handle.db;
  let clock = Date.parse("2026-11-30T00:00:00Z");
  const at = new Date(clock).toISOString();
  const root = database
    .insert(mediaRoots)
    .values({
      name: "动漫",
      containerPath: "emby://board-upgrade",
      mediaType: "tv",
      lastScanStatus: "completed",
      lastScannedAt: at,
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
  const item = database
    .insert(libraryItems)
    .values({
      mediaRootId: root.id,
      relativePath: "episode001",
      embyItemId: "episode001",
      embySeriesId: "series001",
      sourceTitle: details.title,
      sourceYear: details.year,
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
  database
    .insert(libraryEpisodes)
    .values({ libraryItemId: item.id, parsedSeason: 1, episodeNumber: 1, createdAt: at })
    .run();
  const start = (revision = "6", boardRevision?: string, supportsEmptyBoards?: readonly TencentBoard[]) => {
    const source = {
      revision,
      boardRevision,
      supportsEmptyBoards,
      fetchBoard: vi.fn(async () => [
        { id: details.id, title: details.title, year: details.year, posterUrl: null, rank: 1 },
      ]),
      fetchWork: vi.fn(async () => structuredClone(details)),
    };
    const service = createTencentAnimeService({ database, source, now: () => clock });
    return { source, service };
  };
  return {
    start,
    store: createTencentStore(database),
    item,
    advance(minutes: number) {
      clock += minutes * 60_000;
    },
  };
}

describe("independent Tencent board protocol and verified empty charts", () => {
  it("rechecks all boards after only their revision changes and retains valid details and manual history", async () => {
    const { start, store, item } = setup();
    const initial = start("6", "boards-1");
    await initial.service.sync();
    initial.service.setMatch(details.id, {
      mode: "manual",
      libraryItemId: item.id,
      season: 1,
      episodeOffset: 0,
    });
    const before = structuredClone(store.get(details.id)!);
    const upgraded = start("6", "boards-2");
    const pending = upgraded.service.catalog();
    expect(pending.boards.every((board) => board.error?.includes("等待重新验证"))).toBe(true);
    expect(pending.items[0].availability.status).toBe("available");
    expect(pending.items[0].detailError).toBeNull();
    await upgraded.service.sync();
    expect(upgraded.source.fetchBoard).toHaveBeenCalledTimes(4);
    expect(upgraded.source.fetchWork).not.toHaveBeenCalled();
    const after = store.get(details.id)!;
    expect(after.binding).toEqual(before.binding);
    expect(after.details).toEqual(before.details);
    expect(after.firstSeenAt).toBe(before.firstSeenAt);
    expect(after.episodeFirstSeen).toEqual(before.episodeFirstSeen);
    expect(after.detailFetchedAt).toBe(before.detailFetchedAt);
    expect(after.sourceRevision).toBe("6");
    expect(upgraded.service.catalog().boards.every((board) => board.sourceRevision === "boards-2")).toBe(true);
    expect(upgraded.service.catalog().items[0].ranks).toHaveLength(4);
    await upgraded.service.sync();
    expect(upgraded.source.fetchBoard).toHaveBeenCalledTimes(4);
    expect(upgraded.source.fetchWork).not.toHaveBeenCalled();
  });

  it("revalidates details separately without refetching boards whose independent revision is unchanged", async () => {
    const { start } = setup();
    await start("5", "boards-2").service.sync();
    const upgraded = start("6", "boards-2");
    expect(upgraded.service.catalog().boards.every((board) => !board.error)).toBe(true);
    expect(upgraded.service.catalog().items[0].availability.status).toBe("unknown");
    await upgraded.service.sync();
    expect(upgraded.source.fetchBoard).not.toHaveBeenCalled();
    expect(upgraded.source.fetchWork).toHaveBeenCalledTimes(1);
    expect(upgraded.service.catalog().items[0].availability.status).toBe("available");
  });

  it("uses the detail revision for boards when no independent revision is supplied", async () => {
    const { start } = setup();
    await start("5").service.sync();
    const upgraded = start("6");
    await upgraded.service.sync();
    expect(upgraded.source.fetchBoard).toHaveBeenCalledTimes(4);
    expect(upgraded.source.fetchWork).toHaveBeenCalledTimes(1);
    expect(upgraded.service.catalog().boards.every((board) => board.sourceRevision === "6")).toBe(true);
  });

  it("records a failed new board revision and avoids immediately retrying it while preserving current ranks", async () => {
    const { start, store, advance } = setup();
    await start("6", "boards-1").service.sync();
    const upgraded = start("6", "boards-2");
    upgraded.source.fetchBoard.mockRejectedValue(new Error("official charts temporarily unavailable"));
    await upgraded.service.sync();
    expect(store.boards().every((board) => board.sourceRevision === "boards-2" && board.error)).toBe(true);
    expect(store.get(details.id)!.ranks.every((rank) => rank.current)).toBe(true);
    advance(1);
    await upgraded.service.sync();
    expect(upgraded.source.fetchBoard).toHaveBeenCalledTimes(4);
    expect(upgraded.source.fetchWork).not.toHaveBeenCalled();
  });

  it("publishes verified empty charts without deleting archived details or the saved binding", async () => {
    const { start, store, item } = setup();
    const initial = start("6", "boards-1");
    await initial.service.sync();
    initial.service.setMatch(details.id, {
      mode: "manual",
      libraryItemId: item.id,
      season: 1,
      episodeOffset: 0,
    });
    const before = structuredClone(store.get(details.id)!);
    const upgraded = start("6", "boards-2", ["hot", "search", "rising", "upcoming"]);
    upgraded.source.fetchBoard.mockResolvedValue([]);
    await upgraded.service.sync();
    expect(upgraded.service.catalog().total).toBe(0);
    expect(upgraded.service.catalog({ scope: "all" }).total).toBe(1);
    expect(store.get(details.id)!.ranks.every((rank) => !rank.current)).toBe(true);
    expect(store.get(details.id)!.binding).toEqual(before.binding);
    expect(store.get(details.id)!.details).toEqual(before.details);
    expect(store.get(details.id)!.firstSeenAt).toBe(before.firstSeenAt);
    expect(store.boards().every((board) => !board.error && board.count === 0)).toBe(true);
    expect(upgraded.source.fetchWork).not.toHaveBeenCalled();
  });

  it("keeps old current ranks when an unverified source returns empty arrays", async () => {
    const { start, store } = setup();
    await start("6", "boards-1").service.sync();
    const upgraded = start("6", "boards-2");
    upgraded.source.fetchBoard.mockResolvedValue([]);
    await upgraded.service.sync();
    expect(upgraded.service.catalog().total).toBe(1);
    expect(store.get(details.id)!.ranks.every((rank) => rank.current)).toBe(true);
    expect(store.boards().every((board) => board.error?.includes("榜单为空"))).toBe(true);
    expect(upgraded.source.fetchWork).not.toHaveBeenCalled();
  });

  it("grants empty-chart capability only to the explicitly verified board", async () => {
    const { start, store } = setup();
    await start("6", "boards-1").service.sync();
    const upgraded = start("6", "boards-2", ["upcoming"]);
    upgraded.source.fetchBoard.mockResolvedValue([]);
    await upgraded.service.sync();
    const ranks = store.get(details.id)!.ranks;
    expect(ranks.find((rank) => rank.board === "upcoming")?.current).toBe(false);
    expect(ranks.filter((rank) => rank.board !== "upcoming").every((rank) => rank.current)).toBe(true);
    expect(store.boards().find((board) => board.board === "upcoming")?.error).toBeNull();
    expect(
      store
        .boards()
        .filter((board) => board.board !== "upcoming")
        .every((board) => board.error),
    ).toBe(true);
  });
});
