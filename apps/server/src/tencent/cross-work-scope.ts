import type { InventoryCandidate } from "./match";
import type { SmartMatchResult, SmartMatchWork } from "./smart-match-types";
import { inferSmartEpisodeAlignments } from "./smart-match-episodes";
import { normalizeSmartTitle, smartVersionConflict } from "./smart-match-title";

/** Missing files alone cannot prove that a source directory concatenates different works. */
export function hasTencentCompanionScope(
  work: SmartMatchWork,
  candidates: InventoryCandidate[],
  result: SmartMatchResult,
): boolean {
  if (
    result.state !== "matched" ||
    ["episode_titles", "episode_titles_approx", "cross_season_titles"].includes(result.method)
  )
    return false;
  const selected = candidates.find((candidate) => candidate.libraryItemId === result.libraryItemId);
  if (!selected) return false;
  const full = normalizeSmartTitle(work.title);
  const scopes = candidates
    .filter((candidate) => !smartVersionConflict(work, candidate))
    .filter((candidate) => [candidate.title, ...candidate.aliases].some((title) => normalizeSmartTitle(title) === full))
    .map(
      (candidate) =>
        new Set(
          candidate.seasonDetails?.flatMap(
            (season) => season.episodes?.map((episode) => `${season.season}:${episode.number}`) ?? [],
          ),
        ).size,
    );
  if (!scopes.some((count) => count > 0) || work.episodes.length <= Math.max(...scopes)) return false;
  const source = new Map(work.episodes.map((episode) => [episode.number, episode]));
  return candidates.some((candidate) => {
    if (
      candidate.libraryItemId === selected.libraryItemId ||
      smartVersionConflict(work, candidate) ||
      (candidate.tmdbId != null && candidate.tmdbId === selected.tmdbId)
    )
      return false;
    return inferSmartEpisodeAlignments(work, candidate).some((alignment) => {
      if (alignment.longestRun < 3) return false;
      const episodes = candidate.seasonDetails?.find((season) => season.season === alignment.season)?.episodes ?? [];
      return (
        alignment.sourceNumbers.filter((number) => {
          const a = source.get(number)?.durationSeconds;
          const b = episodes.find((episode) => episode.number === number + alignment.offset)?.durationSeconds;
          return (
            typeof a === "number" &&
            typeof b === "number" &&
            a > 0 &&
            b > 0 &&
            Number.isFinite(a) &&
            Number.isFinite(b) &&
            Math.abs(a - b) / Math.max(a, b) <= 0.25
          );
        }).length >= 3
      );
    });
  });
}
