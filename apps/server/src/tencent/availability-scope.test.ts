import { describe, expect, it } from "vitest";
import type { TencentAnimeMatch, TencentEpisode } from "@emby-task-center/contracts/tencent-anime";
import type { InventoryCandidate } from "./match";
import type { StoredWork } from "./store";
import { tencentAvailability } from "./availability";

const now = Date.parse("2026-11-30T00:00:00Z"),
  at = new Date(now).toISOString();
const settings = { enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 };
function fixture() {
  const episodes: TencentEpisode[] = [1, 2, 3, 4].map((number) => ({
    id: `source${number}`,
    number,
    title: `第${number}集`,
    access: "vip",
    availableAt: null,
  }));
  const work: StoredWork = {
    details: {
      id: "cover",
      title: "跨作动画",
      year: 2026,
      tmdbId: null,
      posterUrl: null,
      overview: "",
      releaseState: "released",
      episodesComplete: true,
      episodes,
      totalEpisodes: 4,
      updateText: null,
    },
    ranks: [],
    firstSeenAt: at,
    lastSeenAt: at,
    detailFetchedAt: at,
    detailAttemptAt: at,
    detailError: null,
    episodeFirstSeen: {},
    binding: { mode: "auto", episodeOffset: 0 },
  };
  const inventory: InventoryCandidate[] = [1, 2].map((id) => ({
    libraryItemId: id,
    rootId: id,
    embyItemId: `series${id}`,
    title: `动画${id}`,
    year: 2026,
    tmdbId: null,
    rootName: `库${id}`,
    seasons: [id],
    aliases: [],
    valid: true,
    episodes: [1, 2].map((number) => ({ season: id, number })),
    identityFetchedAt: now,
    identityInventoryComplete: true,
    remoteInventory: [1, 2].map((number) => ({ season: id, number })),
  }));
  const match: TencentAnimeMatch = {
    mode: "auto",
    state: "matched",
    targetType: "series",
    libraryItemId: 1,
    embyItemId: "series1",
    title: "动画1",
    season: 1,
    episodeOffset: 0,
    candidates: [],
    evidence: [],
    reason: null,
    segments: [
      { libraryItemId: 1, season: 1, sourceStart: 1, sourceEnd: 2, episodeOffset: 0, available: true },
      { libraryItemId: 2, season: 2, sourceStart: 3, sourceEnd: 4, episodeOffset: -2, available: true },
    ],
  };
  const availability = () => tencentAvailability(work, match, inventory, true, settings, now);
  return { work, episodes, inventory, match, availability };
}
function split(episode: TencentEpisode) {
  episode.parts = ["上", "下"].map((label) => ({
    id: `${episode.id}-${label}`,
    label: label as "上" | "下",
    title: `第${episode.number}集${label}`,
    durationSeconds: 600,
    access: "vip",
    availableAt: null,
  }));
}

describe("availability resolves each episode against its own work and season", () => {
  it("does not infer ordinary missing episodes from a recently read but incomplete Emby inventory", () => {
    const { work, match, inventory, availability } = fixture();
    delete match.segments;
    work.details.episodes = work.details.episodes.slice(0, 2);
    inventory[0].episodes = [{ season: 1, number: 1 }];
    inventory[0].remoteInventory = [{ season: 1, number: 1 }];
    inventory[0].identityInventoryComplete = false;
    expect(availability()).toMatchObject({ status: "unknown", localEpisodeNumbers: [1], missingEpisodes: [] });
    inventory[0].identityInventoryComplete = true;
    expect(availability().missingEpisodes.map((episode) => episode.number)).toEqual([2]);
  });
  it("accepts a confirmed split in the second work without borrowing primary-season mappings", () => {
    const { episodes, inventory, availability } = fixture();
    split(episodes[2]);
    inventory[1].logicalMappings = [
      {
        season: 2,
        logicalNumber: 1,
        physicalNumbers: [1, 2],
        status: "complete",
        confirmedByRemote: true,
        evidence: ["当前实际视频证据"],
      },
    ];
    expect(availability()).toMatchObject({ status: "available", localEpisodeNumbers: [1, 2, 3, 4] });
    expect(availability().pendingEpisodes).toBeUndefined();
  });
  it("isolates the second work's uncertain edition while still reporting another true missing episode", () => {
    const { inventory, availability } = fixture();
    inventory[1].logicalIssues = [{ season: 2, number: 1, status: "unknown", reason: "长版未核实" }];
    inventory[1].remoteInventory = [{ season: 2, number: 1 }];
    const result = availability();
    expect(result.status).toBe("missing_episodes");
    expect(result.localEpisodeNumbers).toEqual([1, 2]);
    expect(result.pendingEpisodes?.map((episode) => episode.number)).toEqual([3]);
    expect(result.missingEpisodes.map((episode) => episode.number)).toEqual([4]);
  });
  it("reports a confirmed incomplete split in a later segment as missing instead of pending forever", () => {
    const { episodes, inventory, availability } = fixture();
    split(episodes[2]);
    inventory[1].logicalIssues = [{ season: 2, number: 1, status: "incomplete", reason: "下半缺失" }];
    inventory[1].logicalMappings = [
      {
        season: 2,
        logicalNumber: 1,
        physicalNumbers: [1],
        status: "incomplete",
        confirmedByRemote: true,
        evidence: ["只存在上半"],
      },
    ];
    const result = availability();
    expect(result.status).toBe("missing_episodes");
    expect(result.localEpisodeNumbers).toEqual([1, 2, 4]);
    expect(result.missingEpisodes.map((episode) => episode.number)).toEqual([3]);
  });
  it("does not accept a different work's same-number mapping as proof for a split", () => {
    const { episodes, inventory, availability } = fixture();
    split(episodes[2]);
    inventory[0].logicalMappings = [
      {
        season: 1,
        logicalNumber: 3,
        physicalNumbers: [3, 4],
        status: "complete",
        confirmedByRemote: true,
        evidence: [],
      },
    ];
    expect(availability().pendingEpisodes?.map((episode) => episode.number)).toEqual([3]);
    expect(availability().localEpisodeNumbers).toEqual([1, 2, 4]);
  });
  it.each(["invalid", new Date(now + 1).toISOString()])("rejects invalid/future detail timestamp %s", (value) => {
    const { work, availability } = fixture();
    work.detailFetchedAt = value;
    expect(availability()).toMatchObject({ status: "unknown", missingEpisodes: [], localEpisodeNumbers: [] });
  });
  it.each(["invalid", new Date(now + 1).toISOString()])("does not declare a first-seen time %s missing", (value) => {
    const { work, inventory, availability } = fixture();
    inventory[1].remoteInventory = [{ season: 2, number: 1 }];
    work.episodeFirstSeen[4] = value;
    expect(availability()).toMatchObject({ status: "unknown", missingEpisodes: [] });
    expect(availability().pendingEpisodes?.map((episode) => episode.number)).toEqual([4]);
  });
});
