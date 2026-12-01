import { expect, it } from "vitest";
import type { StoredWork } from "./store";
import { createTencentMatchIndex, matchTencentWork, type InventoryCandidate } from "./match";
import { tencentAvailability } from "./availability";

const now = Date.parse("2026-11-30T12:00:00Z"),
  at = new Date(now).toISOString();
const settings = { enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 };
function work(): StoredWork {
  return {
    details: {
      id: "variety01",
      category: "variety",
      title: "远行节目 第2季",
      year: 2026,
      posterUrl: null,
      overview: "",
      tmdbId: null,
      releaseState: "released",
      episodesComplete: true,
      totalEpisodes: null,
      updateText: null,
      episodes: [1, 2].map((number) => ({
        id: `period${number}`,
        number,
        title: `第${number}期`,
        label: `第${number}期`,
        period: { issue: number },
        access: "paid",
        availableAt: null,
        durationSeconds: 3600,
        parts: ["上", "下"].map((label) => ({
          id: `period${number}${label}`,
          label: label as "上" | "下",
          title: `第${number}期${label}`,
          access: "paid" as const,
          availableAt: null,
          durationSeconds: 1800,
        })),
      })),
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
}
function item(values: Partial<InventoryCandidate> = {}): InventoryCandidate {
  return {
    libraryItemId: 1,
    rootId: 1,
    embyItemId: "show1",
    title: "远行节目",
    year: 2025,
    tmdbId: 100,
    rootName: "综艺",
    seasons: [1, 2],
    episodes: [],
    aliases: [],
    valid: true,
    contentKind: "variety",
    identityFetchedAt: now,
    identityInventoryComplete: true,
    remoteInventory: [
      { season: 2, number: 10, title: "第1期上：出发", durationSeconds: 1800 },
      { season: 2, number: 11, title: "第1期下：归来", durationSeconds: 1800 },
      { season: 2, number: 12, title: "第2期", durationSeconds: 3600 },
    ],
    ...values,
  };
}
function evaluate(w = work(), items = [item()]) {
  const match = matchTencentWork(w, items, [], createTencentMatchIndex(items, [], [w], now));
  return { match, availability: tencentAvailability(w, match, items, true, settings, now) };
}
it("associates physical upper/lower files by issue identity, not the local episode number", () => {
  const result = evaluate();
  expect(result.match).toMatchObject({ state: "matched", season: 2, method: "period_identity", confidence: "high" });
  expect(result.match.episodeLinks?.map((entry) => entry.number)).toEqual([10, 11, 12]);
  expect(result.availability).toMatchObject({ status: "available", localEpisodeNumbers: [1, 2] });
});
it("uses explicit issue and half labels when strm inventory does not expose a runtime", () => {
  const candidate = item();
  candidate.remoteInventory = candidate.remoteInventory!.map((row) => ({ ...row, durationSeconds: null }));
  // The combined ordinary issue has no split labels, so it still needs a runtime to prove both source parts.
  candidate.remoteInventory = candidate.remoteInventory.filter((row) => row.number !== 12);
  const result = evaluate(work(), [candidate]);
  expect(result.availability.localEpisodeNumbers).toEqual([1]);
  expect(result.availability.missingEpisodes.map((episode) => episode.number)).toEqual([2]);
});
it("reports a missing lower file without hiding the other proven complete issue", () => {
  const candidate = item();
  candidate.remoteInventory = candidate.remoteInventory!.filter((row) => row.number !== 11);
  const result = evaluate(work(), [candidate]);
  expect(result.availability).toMatchObject({
    status: "missing_episodes",
    missingEpisodes: [{ number: 1 }],
    localEpisodeNumbers: [2],
  });
  expect(result.availability.missingEpisodes[0].label).toBe("第1期（缺下篇）");
});
it("keeps an unknown cut separate from another confirmed missing issue", () => {
  const result = evaluate(work(), [
    item({ remoteInventory: [{ season: 2, number: 10, title: "第1期上：出发", durationSeconds: 300 }] }),
  ]);
  expect(result.availability.status).toBe("missing_episodes");
  expect(result.availability.pendingEpisodes?.map((entry) => entry.number)).toEqual([1]);
  expect(result.availability.missingEpisodes.map((entry) => entry.number)).toEqual([2]);
});
it("uses explicit dates across year seasons without converting YYYYMMDD into a local ordinal", () => {
  const w = work();
  w.details.title = "远行节目";
  w.details.episodes = ["2025-12-31", "2026-01-01"].map((date) => ({
    id: date,
    number: Number(date.replaceAll("-", "")),
    title: `${date}期`,
    label: `${date}期`,
    period: { date },
    access: "paid",
    availableAt: null,
  }));
  const result = evaluate(w, [
    item({
      seasons: [2025, 2026],
      seasonDetails: [{ season: 2026, premiereYear: 2026 }],
      remoteInventory: [
        { season: 2025, number: 45, title: "20251231期" },
        { season: 2026, number: 2, title: "新年正片", airDate: "2026-01-01" },
      ],
    }),
  ]);
  expect(result.match.season).toBeNull();
  expect(result.availability).toMatchObject({ status: "available", localEpisodeNumbers: [20251231, 20260101] });
});
it("matches dated upper/lower labels across local numbering schemes", () => {
  const w = work();
  w.details.title = "远行节目";
  w.details.episodes = [{ ...w.details.episodes[0], number: 20261129, period: { date: "2026-11-29" } }];
  const result = evaluate(w, [
    item({
      remoteInventory: [
        { season: 2026, number: 40, title: "2026-11-29期（上）" },
        { season: 2026, number: 41, title: "2026年11月29日（下）" },
      ],
    }),
  ]);
  expect(result.availability.status).toBe("available");
  expect(result.availability.localEpisodeNumbers).toEqual([20261129]);
});
it("never substitutes an additional paid extra for a paid main issue", () => {
  const result = evaluate(work(), [
    item({
      remoteInventory: [
        { season: 2, number: 10, title: "第1期特别加更", durationSeconds: 3600 },
        { season: 2, number: 11, title: "第2期纯享", durationSeconds: 3600 },
      ],
    }),
  ]);
  expect(result.availability.missingEpisodes.map((entry) => entry.number)).toEqual([1, 2]);
});
it.each([
  { identityFetchedAt: now - 900_000 },
  { identityFetchedAt: now + 1 },
  { identityInventoryComplete: false },
  { inventoryScannedAt: now + 1 },
])("does not turn stale or partial Emby evidence into missing periods: %j", (changes) => {
  const result = evaluate(work(), [item({ ...changes, remoteInventory: [] })]);
  expect(result.availability.status).toBe("unknown");
  expect(result.availability.missingEpisodes).toEqual([]);
});
it("cannot prove absence if ordinary library files still lack date or issue metadata", () => {
  const result = evaluate(work(), [item({ remoteInventory: [{ season: 2, number: 10, title: "旅程开始" }] })]);
  expect(result.availability.status).toBe("unknown");
  expect(result.availability.pendingEpisodes).toHaveLength(2);
});
it("does not reuse an old year when issue numbers reset and the season is unknown", () => {
  const w = work();
  w.details.title = "远行节目";
  const result = evaluate(w, [item({ seasons: [1], year: 2025 })]);
  expect(result.match.state).toBe("ambiguous");
  expect(result.availability.missingEpisodes).toEqual([]);
});
it("uses an explicit current-year directory scope rather than the original series release year", () => {
  const w = work();
  w.details.title = "远行节目";
  w.details.year = 2010;
  w.details.directoryScope = { year: 2026, label: "2026年度已上线正片" };
  const candidate = item({ seasons: [2025, 2026] });
  candidate.remoteInventory = candidate.remoteInventory!.map((row) => ({ ...row, season: 2026 }));
  const result = evaluate(w, [candidate]);
  expect(result.match.season).toBe(2026);
  expect(result.availability.status).toBe("available");
});
it("recognizes a separately named season stored as S01 and rejects a different named season", () => {
  const candidate = item({ title: "远行节目 第2季", seasons: [1] });
  candidate.remoteInventory = candidate.remoteInventory!.map((row) => ({ ...row, season: 1 }));
  expect(evaluate(work(), [candidate]).availability.status).toBe("available");
  expect(evaluate(work(), [{ ...candidate, title: "远行节目 第3季" }]).match.state).toBe("ambiguous");
});
it("does not identify a remake solely by reset issue numbers when the known season year conflicts", () => {
  const result = evaluate(work(), [item({ seasonDetails: [{ season: 2, premiereYear: 2020 }] })]);
  expect(result.match.state).toBe("ambiguous");
  expect(result.availability.missingEpisodes).toEqual([]);
});
it("merges only proven equivalent copies and uses union period coverage", () => {
  const a = item({ remoteInventory: [{ season: 2, number: 11, title: "第1期", durationSeconds: 3600 }] });
  const b = item({
    libraryItemId: 2,
    rootId: 2,
    embyItemId: "show2",
    remoteInventory: [{ season: 2, number: 50, title: "第2期", durationSeconds: 3600 }],
  });
  expect(evaluate(work(), [a, b]).availability.status).toBe("available");
  expect(evaluate(work(), [a, { ...b, tmdbId: 200 }]).match.state).toBe("ambiguous");
  const result = evaluate(work(), [a, { ...b, identityFetchedAt: now - 900_000 }]);
  expect(result.availability.localEpisodeNumbers).toEqual([1]);
  expect(result.availability.missingEpisodes).toEqual([]);
});
it("unions independently verified halves from equivalent inventories without counting copies", () => {
  const w = work();
  w.details.episodes = [w.details.episodes[0]];
  const a = item({ remoteInventory: [item().remoteInventory![0]] });
  const b = item({ libraryItemId: 2, rootId: 2, embyItemId: "copy", remoteInventory: [item().remoteInventory![1]] });
  const result = evaluate(w, [a, b]);
  expect(result.availability.status).toBe("available");
  expect(result.match.episodeLinks?.map((entry) => entry.libraryItemId)).toEqual([1, 2]);
  expect(evaluate(w, [a, { ...b, tmdbId: 999 }]).match.state).toBe("ambiguous");
});
it("applies exact period coverage to an existing manual target instead of date/number arithmetic", () => {
  const w = work();
  w.binding = { mode: "manual", libraryItemId: 1, rootId: 1, season: 2, episodeOffset: 500 };
  const result = evaluate(w);
  expect(result.match.mode).toBe("manual");
  expect(result.availability.status).toBe("available");
});
it("accepts only the currently released upper part without assuming the future lower part", () => {
  const w = work();
  w.details.episodes = [w.details.episodes[0]];
  const episode = w.details.episodes[0];
  episode.parts = [episode.parts![0]];
  episode.durationSeconds = 1800;
  episode.label = "第1期（上）";
  const result = evaluate(w, [item({ remoteInventory: [item().remoteInventory![0]] })]);
  expect(result.availability.status).toBe("available");
  expect(result.match.episodeLinks?.map((entry) => entry.number)).toEqual([10]);
});
