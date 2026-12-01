import type { InventoryCandidate } from "./match";
import type { SmartEpisodeEvidence } from "./smart-match-types";
import { normalizeSmartTitle } from "./smart-match-title";
import { smartEpisodeNearSimilarity } from "./smart-match-similarity";

export function sourceHalf(title: string): { number: number; label: "上" | "下" } | null {
  const value = title.normalize("NFKC");
  const match = value.match(
    /(?:^|第|\s)(\d+)\s*(?:集|话|話|回)?\s*(?:\(\s*([上下])(?:半|部|集)?\s*\)|[·:：|\s]+([上下])(?:半|部|集)?(?:\s|$))/,
  );
  return match ? { number: Number(match[1]), label: (match[2] ?? match[3]) as "上" | "下" } : null;
}
export function storyTitle(episode: SmartEpisodeEvidence): string {
  return normalizeSmartTitle(
    (episode.subtitle || episode.title || "")
      .normalize("NFKC")
      .replace(/^\s*S\d+E\d+\s*[-:|·]?\s*/i, "")
      .replace(/^\s*(?:episode|ep)\s*\.?\s*\d+\s*[-:|·]?\s*/i, "")
      .replace(/^(?:\s*(?:第\s*)?\d+\s*(?:集|话|話|回)?\s*(?:\([上下](?:半|部|集)?\))?\s*[-:|·]?\s*)+/u, "")
      .replace(/[|丨]/g, ""),
  );
}
export function durationAgrees(a: number | null | undefined, b: number | null | undefined): boolean {
  return (
    typeof a === "number" &&
    typeof b === "number" &&
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    a > 0 &&
    b > 0 &&
    Math.abs(a - b) <= Math.max(90, Math.min(180, Math.max(a, b) * 0.15))
  );
}
export function episodeAgrees(source: SmartEpisodeEvidence, target: SmartEpisodeEvidence): boolean {
  if (!durationAgrees(source.durationSeconds, target.durationSeconds)) return false;
  const a = storyTitle(source),
    b = storyTitle(target);
  return a.length >= 4 && b.length >= 4 && (a === b || smartEpisodeNearSimilarity(a, b, source, target) > 0);
}
export function sequenceEpisodeAgrees(
  source: SmartEpisodeEvidence,
  target: SmartEpisodeEvidence,
  beforeSource: SmartEpisodeEvidence | undefined,
  afterSource: SmartEpisodeEvidence | undefined,
  beforeTarget: SmartEpisodeEvidence[] | undefined,
  afterTarget: SmartEpisodeEvidence[] | undefined,
): boolean {
  return (
    durationAgrees(source.durationSeconds, target.durationSeconds) &&
    !!beforeSource &&
    !!afterSource &&
    beforeTarget?.length === 1 &&
    afterTarget?.length === 1 &&
    episodeAgrees(beforeSource, beforeTarget[0]) &&
    episodeAgrees(afterSource, afterTarget[0])
  );
}

export interface Fact extends SmartEpisodeEvidence {
  season: number;
}
export function localFacts(candidate: InventoryCandidate): Fact[] {
  const remote = candidate.remoteInventory as
    Array<{ season: number; number: number; title?: string; durationSeconds?: number }> | undefined;
  const remoteSeasons = new Set(
    remote
      ?.filter((episode) => typeof episode.title === "string" && episode.durationSeconds != null)
      .map((episode) => episode.season),
  );
  const inventory = candidate.remoteInventory ?? candidate.episodes;
  const present = new Set(inventory.map((episode) => `${episode.season}:${episode.number}`));
  return [
    ...(remote ?? []).filter((episode) => remoteSeasons.has(episode.season)),
    ...(candidate.seasonDetails ?? [])
      .filter((season) => !remoteSeasons.has(season.season))
      .flatMap((season) => (season.episodes ?? []).map((episode) => ({ ...episode, season: season.season }))),
  ].filter((episode) => present.has(`${episode.season}:${episode.number}`));
}
