import type { FollowEpisodeDetail, FollowSeasonResult, FollowWork } from "@emby-task-center/contracts/follow";
import { describe, expect, it } from "vitest";
import { summarizeFollowChanges } from "./follow-changes";

const now = new Date("2026-12-04T07:30:00Z");
const episode = (
  number: number,
  status: Extract<FollowEpisodeDetail, { kind: "catalog" }>["status"],
): FollowEpisodeDetail => ({
  kind: "catalog",
  number,
  status,
  title: null,
  airDate: null,
  files: [],
});
const season = (fields: Partial<FollowSeasonResult> = {}): FollowSeasonResult => ({
  seasonNumber: 1,
  name: "第 1 季",
  status: "pending",
  aired: 0,
  owned: 0,
  missing: [],
  nextEpisode: null,
  ...fields,
});
const work = (seasons: FollowSeasonResult[], fields: Partial<FollowWork> = {}): FollowWork => ({
  key: "tv:42",
  type: "tv",
  title: "微光",
  year: 2022,
  overview: null,
  tmdbId: 42,
  tmdbStatus: null,
  match: "matched",
  itemIds: ["local-42"],
  seasons,
  mappings: [],
  warning: null,
  ...fields,
});

describe("follow change reporting", () => {
  it("distinguishes new files, resolved gaps and newly verified gaps", () => {
    const previous = season({
      episodeDetails: [episode(1, "missing"), episode(2, "pending"), episode(3, "scheduled")],
    });
    const current = season({ episodeDetails: [episode(1, "owned"), episode(2, "owned"), episode(3, "missing")] });
    const result = summarizeFollowChanges([work([previous])], [work([current])], now);
    expect(result?.checkedAt).toBe(now.toISOString());
    expect(result?.items).toMatchObject([
      { kind: "episodes_added", episodes: [2], episodeCount: 1 },
      { kind: "missing_resolved", episodes: [1], episodeCount: 1 },
      { kind: "missing_detected", episodes: [3], episodeCount: 1 },
    ]);
  });

  it("reports an announced premiere and a revised date while ignoring ordinary progression to another episode", () => {
    const first = work([season()]);
    const event = work([season({ premiereDate: "2026-12-10" })]);
    expect(summarizeFollowChanges([first], [event], now)?.items).toMatchObject([
      { kind: "schedule_announced", episodeNumber: null, airDate: "2026-12-10" },
    ]);
    expect(
      summarizeFollowChanges([event], [work([season({ nextEpisode: { number: 1, airDate: "2026-12-12" } })])], now)
        ?.items,
    ).toMatchObject([{ kind: "schedule_changed", episodeNumber: 1, airDate: "2026-12-12" }]);
    expect(
      summarizeFollowChanges(
        [work([season({ nextEpisode: { number: 1, airDate: "2026-12-10" } })])],
        [work([season({ nextEpisode: { number: 2, airDate: "2026-12-17" } })])],
        now,
      ),
    ).toBeUndefined();
  });

  it("keeps the first check, stale results, brief outages and replacements from creating inventory events", () => {
    const previous = work([season({ episodeDetails: [episode(1, "missing")] })]);
    const restored = work([season({ episodeDetails: [episode(1, "owned")] })]);
    expect(summarizeFollowChanges([], [restored], now)).toBeUndefined();
    expect(summarizeFollowChanges([previous], [{ ...restored, stale: true }], now)).toBeUndefined();
    expect(summarizeFollowChanges([previous], [{ ...restored, itemIds: ["replacement"] }], now)).toBeUndefined();
    expect(
      summarizeFollowChanges([previous], [work([season({ episodeDetails: [episode(1, "pending")] })])], now),
    ).toBeUndefined();
  });
});
