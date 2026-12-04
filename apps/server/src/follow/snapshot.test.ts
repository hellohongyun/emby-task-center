import type { FollowEpisodeDetail, FollowWork } from "@emby-task-center/contracts/follow";
import { describe, expect, it } from "vitest";
import { pageFollowEpisodes } from "./episode-reader";
import { publishSnapshot, readOverview, readSnapshot, visibleWorks, type FollowRow } from "./snapshot";

const files = [{ name: "系列.S01E01.strm", localSeason: 1, number: 1, endNumber: null, match: "number" as const }];
const details: FollowEpisodeDetail[] = Array.from({ length: 43 }, (_, index) => ({
  kind: "catalog",
  number: index + 1,
  title: null,
  status: index === 0 ? "owned" : index === 42 ? "missing" : "pending",
  airDate: "2025-05-10",
  files: index === 0 ? files : [],
}));
const work: FollowWork = {
  key: "tv:42",
  type: "tv",
  title: "远山纪事",
  year: null,
  overview: null,
  tmdbId: 42,
  tmdbStatus: null,
  match: "matched",
  itemIds: ["selected"],
  mappings: [],
  warning: null,
  seasons: [
    {
      seasonNumber: 1,
      name: "第 1 季",
      aired: 1,
      owned: 1,
      status: "missing",
      missing: [43],
      nextEpisode: null,
      episodeDetails: details,
    },
  ],
};
const now = new Date("2026-12-07T03:00:00Z");
const selected = new Set(["selected"]);
function row(works: string): FollowRow {
  return {
    libraryId: "library",
    enabled: true,
    revision: 0,
    works,
    overrides: "{}",
    resultScope: "connection",
    inventoryKey: null,
    checkedAt: "2026-12-03T03:00:00.000Z",
    nextCheckAt: null,
    error: null,
  };
}

describe("detailed follow snapshots", () => {
  it("reads legacy snapshots and returns only counts in the overview", () => {
    const saved = row(JSON.stringify([{ ...work, posterUrl: "/legacy" }]));
    expect(readSnapshot(saved).works).toEqual([work]);
    const visible = readOverview(saved, "connection", selected);
    expect(visible.works[0]?.seasons[0]?.detailCount).toBe(43);
    expect(JSON.stringify(visible)).not.toContain("S01E01");
    expect(readOverview(saved, "other", selected).works).toEqual([]);
    expect(visibleWorks(saved, "connection", new Set())).toEqual([]);
  });

  it("pages rows and applies the missing filter before slicing", () => {
    expect(pageFollowEpisodes(work, { work: work.key, season: 1, filter: "all", offset: 0 })).toMatchObject({
      limit: 40,
      total: 43,
      rows: details.slice(0, 40),
    });
    expect(pageFollowEpisodes(work, { work: work.key, season: 1, filter: "all", offset: 40 }).rows).toEqual(
      details.slice(40),
    );
    expect(pageFollowEpisodes(work, { work: work.key, season: 1, filter: "missing", offset: 0 }).rows).toEqual(
      details.slice(-1),
    );
  });

  it("separates undated catalogue entries in old and new snapshots from file issues and dated gaps", () => {
    const local = { kind: "local", reason: "outside_catalog", file: { ...files[0]!, number: 46 } } as const;
    const old = { kind: "catalog", number: 44, title: null, airDate: null, status: "pending", files: [] } as const;
    const saved = {
      ...work,
      seasons: [
        {
          ...work.seasons[0]!,
          episodeDetails: [
            ...details,
            { ...old, files: [] },
            { ...old, files: [], number: 45, status: "unknown_air_date" as const },
            local,
          ],
        },
      ],
    };
    const query = { work: work.key, season: 1, offset: 0 };
    expect(pageFollowEpisodes(saved, { ...query, filter: "unknown_air_date" })).toMatchObject({
      total: 2,
      rows: [
        { number: 44, status: "unknown_air_date" },
        { number: 45, status: "unknown_air_date" },
      ],
    });
    expect(pageFollowEpisodes(saved, { ...query, filter: "unresolved", offset: 40 })).toMatchObject({
      total: 42,
      rows: [{ number: 42, status: "pending" }, local],
    });
  });

  it("keeps the last meaningful changes attached to the same visible work and preserves them on full failure", () => {
    const before = row(JSON.stringify([work]));
    const updated: FollowWork = {
      ...work,
      seasons: [
        {
          ...work.seasons[0]!,
          episodeDetails: details.map((entry) =>
            entry.kind === "catalog" && entry.number === 43 ? { ...entry, status: "owned" } : entry,
          ),
        },
      ],
    };
    const next = publishSnapshot(before, "connection", selected, { works: [updated] }, now);
    const saved = { ...before, ...next.fields };
    expect(readOverview(saved, "connection", selected).latestChanges?.items).toMatchObject([
      { kind: "missing_resolved", episodes: [43] },
    ]);
    expect(readOverview(saved, "connection", new Set()).latestChanges).toBeUndefined();
    const unchanged = publishSnapshot(
      saved,
      "connection",
      selected,
      { works: [updated] },
      new Date(now.valueOf() + 1000),
    );
    expect(readSnapshot({ ...saved, ...unchanged.fields }).changes?.checkedAt).toBe(now.toISOString());
    expect(publishSnapshot(saved, "connection", selected, undefined, now).fields).not.toHaveProperty("works");
  });
});
