import { expect, it } from "vitest";
import { createTencentMatchIndex, matchTencentWork, type InventoryCandidate } from "./match";
import type { StoredWork } from "./store";

function work(tmdbId: number | null = null): StoredWork {
  return {
    details: {
      id: "anime1",
      title: "动画",
      year: 2026,
      tmdbId,
      posterUrl: null,
      overview: "",
      releaseState: "released",
      episodesComplete: true,
      episodes: [{ id: "episode1", number: 1, title: "第1集", access: "vip", availableAt: null }],
      totalEpisodes: null,
      updateText: null,
    },
    ranks: [],
    firstSeenAt: "",
    lastSeenAt: "",
    detailFetchedAt: null,
    detailAttemptAt: null,
    detailError: null,
    episodeFirstSeen: {},
    binding: { mode: "auto", episodeOffset: 0 },
  };
}
function candidate(values: Partial<InventoryCandidate> = {}): InventoryCandidate {
  return {
    libraryItemId: 1,
    rootId: 1,
    embyItemId: "series1",
    title: "动画",
    year: 2026,
    tmdbId: null,
    rootName: "动漫",
    seasons: [1],
    episodes: [],
    aliases: [],
    valid: true,
    ...values,
  };
}

it.each([false, true])("keeps compatible missing-year identities in review, indexed=%s", (indexed) => {
  const inventory = [candidate({ year: null })];
  const result = matchTencentWork(work(), inventory, [], indexed ? createTencentMatchIndex(inventory, []) : undefined);
  expect(result.state).toBe("ambiguous");
  expect(result.candidates.map((entry) => entry.libraryItemId)).toContain(1);
});
it.each([false, true])("does not substitute a conflicting known TMDB identity, indexed=%s", (indexed) => {
  const inventory = [candidate({ tmdbId: 8 })];
  expect(
    matchTencentWork(work(9), inventory, [], indexed ? createTencentMatchIndex(inventory, []) : undefined).state,
  ).toBe("ambiguous");
});
it.each([false, true])("allows exact title/year when the local TMDB identity is absent, indexed=%s", (indexed) => {
  const inventory = [candidate()];
  expect(
    matchTencentWork(work(9), inventory, [], indexed ? createTencentMatchIndex(inventory, []) : undefined).state,
  ).toBe("matched");
});
