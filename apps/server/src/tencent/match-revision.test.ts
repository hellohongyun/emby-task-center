import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { libraryEpisodes, libraryItems, mediaRoots } from "@emby-task-center/database/schema";
import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { saveTencentBinding } from "./mapping";
import { bumpTencentMatchRevision, readTencentMatchRevision } from "./match-revision";
import { createTencentStore, type StoredWork } from "./store";
import { tencentSystemInputSignature } from "../virtual-libraries/tencent-system/input-signature";
import { createTencentSystemLibraryService } from "../virtual-libraries/tencent-system/service";
import { readTencentSystemEntries, readTencentSystemState } from "../virtual-libraries/tencent-system/store";
import { tencentSystemLibraryIds } from "../virtual-libraries/tencent-system/definitions";
import { fakeSnapshots, fakeWork } from "../virtual-libraries/tencent-system/test-support";

let database: DatabaseHandle | undefined;
afterEach(() => {
  database?.close();
  database = undefined;
});

function fixture() {
  database = createDatabase(":memory:");
  const now = new Date().toISOString();
  const tvRoot = database.db
    .insert(mediaRoots)
    .values({
      name: "剧集库",
      mediaType: "tv",
      containerPath: "emby:tv",
      enabled: true,
      lastScanStatus: "completed",
      lastScannedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  const series = database.db
    .insert(libraryItems)
    .values({
      mediaRootId: tvRoot.id,
      relativePath: "故事",
      embyItemId: "series-1",
      embySeriesId: "series-1",
      sourceTitle: "故事",
      sourceYear: 2026,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  database.db
    .insert(libraryEpisodes)
    .values({ libraryItemId: series.id, parsedSeason: 1, episodeNumber: 1, createdAt: now })
    .run();
  const movieRoot = database.db
    .insert(mediaRoots)
    .values({
      name: "电影库",
      mediaType: "movie",
      containerPath: "emby:movie",
      enabled: true,
      lastScanStatus: "completed",
      lastScannedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  const movie = database.db
    .insert(libraryItems)
    .values({
      mediaRootId: movieRoot.id,
      relativePath: "影片",
      embyItemId: "movie-1",
      sourceTitle: "影片",
      sourceYear: 2026,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  const details: TencentWorkDetails = {
    id: "https://v/cid-work",
    title: "故事",
    year: 2026,
    posterUrl: null,
    overview: "",
    tmdbId: null,
    releaseState: "released",
    episodes: [{ id: "video-1", number: 1, title: "第1集", access: "free", availableAt: null }],
    episodesComplete: true,
    totalEpisodes: 1,
    updateText: null,
  };
  const work: StoredWork = {
    details,
    ranks: [],
    firstSeenAt: now,
    lastSeenAt: now,
    detailFetchedAt: now,
    detailAttemptAt: now,
    detailError: null,
    episodeFirstSeen: {},
    binding: { mode: "auto", episodeOffset: 0 },
  };
  createTencentStore(database.db).write(work);
  return { database, series, movie };
}

describe("tencent match revision", () => {
  it("increments only after a successful binding transaction for every mode", () => {
    const { database, series, movie } = fixture();
    expect(readTencentMatchRevision(database.db)).toBe(0);
    saveTencentBinding(database.db, "https://v/cid-work", { mode: "auto", episodeOffset: 0 });
    expect(readTencentMatchRevision(database.db)).toBe(1);
    saveTencentBinding(database.db, "https://v/cid-work", { mode: "ignored", episodeOffset: 0 });
    expect(readTencentMatchRevision(database.db)).toBe(2);
    saveTencentBinding(database.db, "https://v/cid-work", {
      mode: "manual",
      libraryItemId: series.id,
      season: 1,
      episodeOffset: 0,
    });
    expect(readTencentMatchRevision(database.db)).toBe(3);
    saveTencentBinding(database.db, "https://v/cid-work", {
      mode: "manual",
      targetType: "movie",
      libraryItemId: movie.id,
      episodeOffset: 0,
    });
    expect(readTencentMatchRevision(database.db)).toBe(4);
    // 恢复自动匹配也是一次有效关联写入口。
    saveTencentBinding(database.db, "https://v/cid-work", { mode: "auto", episodeOffset: 0 });
    expect(readTencentMatchRevision(database.db)).toBe(5);
  });

  it("does not signal invalidation for rejected or rolled-back writes", () => {
    const { database, series } = fixture();
    bumpTencentMatchRevision(database.db);
    expect(readTencentMatchRevision(database.db)).toBe(1);
    expect(() => saveTencentBinding(database.db, "https://v/cid-missing", { mode: "auto", episodeOffset: 0 })).toThrow(
      "tencent_work_not_found",
    );
    expect(() =>
      saveTencentBinding(database.db, "https://v/cid-work", {
        mode: "manual",
        libraryItemId: series.id,
        season: 9,
        episodeOffset: 0,
      }),
    ).toThrow("invalid_emby_binding");
    expect(readTencentMatchRevision(database.db)).toBe(1);
  });

  it("changes the system-library input signature only for committed binding writes", () => {
    const { database } = fixture();
    const before = tencentSystemInputSignature(database.db).signature;
    expect(() =>
      saveTencentBinding(database.db, "https://v/cid-work", {
        mode: "manual",
        libraryItemId: 999999,
        season: 1,
        episodeOffset: 0,
      }),
    ).toThrow("invalid_emby_binding");
    expect(tencentSystemInputSignature(database.db).signature).toBe(before);
    // 忽略与恢复自动匹配通过同一写入口，都会让系统库签名失效。
    saveTencentBinding(database.db, "https://v/cid-work", { mode: "ignored", episodeOffset: 0 });
    const ignored = tencentSystemInputSignature(database.db).signature;
    expect(ignored).not.toBe(before);
    saveTencentBinding(database.db, "https://v/cid-work", { mode: "auto", episodeOffset: 0 });
    expect(tencentSystemInputSignature(database.db).signature).not.toBe(ignored);
  });

  it("rebuilds the system library after a committed binding change, without waiting for collection", async () => {
    const { database, movie } = fixture();
    const hotId = tencentSystemLibraryIds.get("tencent:hot")!;
    let works = [
      fakeWork({
        id: "https://v/cid-work",
        title: "故事",
        ranks: [{ category: "tv", rank: 1 }],
      }),
    ];
    const service = createTencentSystemLibraryService({
      database: database.db,
      readCatalog: (category) => fakeSnapshots(works).find((snapshot) => snapshot.category === category)!,
      minimumRebuildIntervalMs: 3_600_000,
    });
    expect((await service.sync()).status).toBe("rebuilt");
    const before = readTencentSystemEntries(database.db, hotId);
    expect(before[0]!.mappings[0]!.type).toBe("Series");
    // 管理员把该作品改为指向另一部已确认电影；本次没有腾讯采集、扫描或设置变化。
    works = [
      fakeWork({
        id: "https://v/cid-work",
        title: "故事",
        ranks: [{ category: "tv", rank: 1 }],
        match: { targetType: "movie", embyItemId: "movie-1", season: null },
        availability: { localEpisodeNumbers: [1] },
      }),
    ];
    saveTencentBinding(database.db, "https://v/cid-work", {
      mode: "manual",
      targetType: "movie",
      libraryItemId: movie.id,
      episodeOffset: 0,
    });
    const rebuilt = await service.sync();
    expect(rebuilt.status).toBe("rebuilt");
    const after = readTencentSystemEntries(database.db, hotId);
    expect(after[0]!.mappings[0]).toMatchObject({ type: "Movie", embyItemId: "movie-1" });
    expect(readTencentSystemState(database.db, hotId)!.state.matchRevision).toBe(readTencentMatchRevision(database.db));
    expect((await service.sync()).status).toBe("skipped");
  });
});
