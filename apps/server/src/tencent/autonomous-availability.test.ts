import { expect, it } from "vitest";
import { tencentAvailability } from "./availability";
import { matchTencentWork, createTencentMatchIndex, type InventoryCandidate } from "./match";
import { tencentMatchingCandidate } from "./live-inventory";
import type { StoredWork } from "./store";
import type { TencentAnimeMatch } from "@emby-task-center/contracts/tencent-anime";

const now = Date.parse("2026-11-29T12:00:00Z"),
  at = new Date(now - 3600_000).toISOString();
const settings = { enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 };
function work(): StoredWork {
  return {
    details: {
      id: "anime001",
      title: "测试动画",
      year: 2018,
      posterUrl: null,
      overview: "",
      tmdbId: null,
      releaseState: "released",
      episodesComplete: true,
      totalEpisodes: 3,
      updateText: null,
      episodes: [1, 2, 3].map((number) => ({
        id: `episode${number}`,
        title: `第${number}集`,
        number,
        access: "vip",
        availableAt: null,
      })),
    },
    ranks: [],
    firstSeenAt: at,
    lastSeenAt: at,
    detailFetchedAt: new Date(now).toISOString(),
    detailAttemptAt: at,
    detailError: null,
    episodeFirstSeen: {},
    binding: { mode: "auto", episodeOffset: 0 },
  };
}
function item(values: Partial<InventoryCandidate> = {}): InventoryCandidate {
  return {
    libraryItemId: 1,
    rootId: 1,
    embyItemId: "series1",
    title: "测试动画",
    year: 2018,
    tmdbId: 100,
    rootName: "动漫",
    seasons: [1],
    episodes: [],
    aliases: [],
    valid: true,
    contentKind: "animation",
    ...values,
  };
}
function match(values: Partial<TencentAnimeMatch> = {}): TencentAnimeMatch {
  return {
    mode: "auto",
    state: "matched",
    libraryItemId: 1,
    embyItemId: "series1",
    title: "测试动画",
    season: 7,
    seasonMissing: true,
    episodeOffset: 0,
    candidates: [],
    reason: null,
    ...values,
  };
}
const availability = (items: InventoryCandidate[], m = match()) =>
  tencentAvailability(work(), m, items, true, settings, now);
it("keeps a pending edition separate from other confirmed missing episodes", () => {
  const inventory = item({
    episodes: [{ season: 1, number: 1 }],
    logicalIssues: [{ season: 1, number: 2, status: "unknown", reason: "剪辑版本待核验" }],
  });
  const result = availability([inventory], match({ season: 1, seasonMissing: false }));
  expect(result.status).toBe("missing_episodes");
  expect(result.missingEpisodes.map((episode) => episode.number)).toEqual([3]);
  expect(result.pendingEpisodes?.map((episode) => episode.number)).toEqual([2]);
  expect(result.localEpisodeNumbers).toEqual([1]);
});
it("requires a fresh complete Emby snapshot before declaring a new season missing", () => {
  expect(availability([item()]).status).toBe("unknown");
  const verified = item({
    identityFetchedAt: now,
    identityInventoryComplete: true,
    remoteInventory: [{ season: 1, number: 1 }],
  });
  expect(availability([verified])).toMatchObject({
    status: "missing_season",
    missingEpisodes: [{ number: 1 }, { number: 2 }, { number: 3 }],
  });
  expect(availability([{ ...verified, identityFetchedAt: now - 900_000 }]).status).toBe("unknown");
  expect(availability([{ ...verified, identityFetchedAt: now + 1 }]).status).toBe("unknown");
  expect(availability([{ ...verified, identityInventoryComplete: false }]).status).toBe("unknown");
});
it("uses fresh actual new-season episodes while the ordinary local scanner catches up", () => {
  const verified = item({
    identityFetchedAt: now,
    identityInventoryComplete: true,
    remoteInventory: [1, 2, 3].map((number) => ({ season: 7, number })),
  });
  expect(tencentMatchingCandidate(verified, now).seasons).toEqual([1, 7]);
  expect(tencentMatchingCandidate({ ...verified, identityFetchedAt: now - 900_000 }, now).seasons).toEqual([1]);
  expect(availability([verified]).status).toBe("available");
  expect(availability([{ ...verified, remoteInventory: [{ season: 7, number: 1 }] }]).status).toBe("missing_episodes");
});
it("merges confirmed equivalent copies using union coverage and protects stale copies", () => {
  const inventory = [
    item({
      episodes: [
        { season: 1, number: 1 },
        { season: 1, number: 2 },
      ],
    }),
    item({
      libraryItemId: 2,
      rootId: 2,
      embyItemId: "copy2",
      episodes: [
        { season: 1, number: 2 },
        { season: 1, number: 3 },
      ],
    }),
  ];
  const m = matchTencentWork(work(), inventory, [], createTencentMatchIndex(inventory, [], [], now));
  expect(m.state).toBe("matched");
  expect(m.sources).toHaveLength(2);
  expect(availability(inventory, m)).toMatchObject({ status: "available", localEpisodeNumbers: [1, 2, 3] });
  const stale = [inventory[0], { ...inventory[1], valid: false, freshnessIssue: "库存过期" }];
  expect(availability(stale, m).status).toBe("unknown");
  expect(
    availability([{ ...inventory[0], episodes: [1, 2, 3].map((number) => ({ season: 1, number })) }, stale[1]], m)
      .status,
  ).toBe("available");
});
it("does not combine a remake or contradictory provider identity into the original work", () => {
  const inventory = [item(), item({ libraryItemId: 2, embyItemId: "remake", year: 2021, tmdbId: 101 })];
  expect(
    matchTencentWork(work(), inventory, [], createTencentMatchIndex(inventory, [], [], now)).sources,
  ).toBeUndefined();
});
it("respects the release waiting time and upcoming metadata for absent seasons", () => {
  const w = work();
  w.episodeFirstSeen = {
    1: new Date(now).toISOString(),
    2: new Date(now).toISOString(),
    3: new Date(now).toISOString(),
  };
  const verified = item({ identityFetchedAt: now, identityInventoryComplete: true, remoteInventory: [] });
  expect(tencentAvailability(w, match(), [verified], true, { ...settings, graceMinutes: 30 }, now).status).toBe(
    "waiting",
  );
  w.details.releaseState = "upcoming";
  expect(tencentAvailability(w, match(), [verified], true, settings, now).status).toBe("upcoming");
});
