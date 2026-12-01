import type { InventoryCandidate } from "./match";
import type { SmartEpisodeEvidence } from "./smart-match-types";
import type { Fact } from "./logical-inventory-evidence";
import { durationAgrees, episodeAgrees, storyTitle } from "./logical-inventory-evidence";
import type { LogicalSourcePart, LogicalSourceEpisode } from "./logical-inventory";

export function remoteFactsProve(
  candidate: InventoryCandidate,
  season: number,
  facts: SmartEpisodeEvidence[],
): boolean {
  if (!candidate.identityInventoryComplete || !candidate.remoteInventory || !facts.length) return false;
  return facts.every((fact) => {
    const remote = candidate.remoteInventory!.filter(
      (entry) => entry.season === season && entry.number === fact.number,
    );
    return (
      remote.length === 1 &&
      typeof remote[0].title === "string" &&
      remote[0].title === fact.title &&
      typeof remote[0].durationSeconds === "number" &&
      Number.isFinite(remote[0].durationSeconds) &&
      remote[0].durationSeconds > 0 &&
      remote[0].durationSeconds === fact.durationSeconds
    );
  });
}
export function splitPartAgrees(part: LogicalSourcePart, fact: SmartEpisodeEvidence): boolean {
  if (!durationAgrees(part.durationSeconds, fact.durationSeconds)) return false;
  const source = { ...part, number: fact.number },
    a = storyTitle(source),
    b = storyTitle(fact);
  return a.length < 4 || b.length < 4 || episodeAgrees(source, fact);
}

/** A complete API absence is only meaningful after its surrounding ordinary episode numbering is proven. */
export function proveAbsentSplit(
  candidate: InventoryCandidate,
  season: number,
  source: LogicalSourceEpisode,
  expected: number,
  sources: Map<number, LogicalSourceEpisode>,
  facts: Map<number, Fact[]>,
): { tail: number; hasFollowing: boolean } | undefined {
  if (
    !candidate.identityInventoryComplete ||
    !candidate.remoteInventory ||
    candidate.remoteInventory.some((entry) => entry.season === season && entry.number === expected)
  )
    return;
  const ordinary = (sourceNumber: number, physical: number) => {
    const remoteSource = sources.get(sourceNumber),
      local = facts.get(physical);
    return (
      !!remoteSource &&
      !remoteSource.parts?.length &&
      local?.length === 1 &&
      episodeAgrees(remoteSource, local[0]) &&
      remoteFactsProve(candidate, season, local)
    );
  };
  const layouts = [1, 2].filter((width) => {
    if (
      Array.from({ length: width }, (_, index) => expected + index).some((number) =>
        candidate.remoteInventory!.some((entry) => entry.season === season && entry.number === number),
      )
    )
      return false;
    return [1, 2, 3].every((step) => ordinary(source.number + step, expected + width - 1 + step));
  });
  if (layouts.length === 1) return { tail: expected + layouts[0] - 1, hasFollowing: true };
  const before = [1, 2, 3].every((step) => ordinary(source.number - step, expected - step));
  const anyFollowing = candidate.remoteInventory.some((entry) => entry.season === season && entry.number > expected);
  if (before && !anyFollowing) return { tail: expected, hasFollowing: false };
  return;
}
