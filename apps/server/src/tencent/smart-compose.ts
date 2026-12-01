import type { SmartMatchResult, SmartMatchWork } from "./smart-match-types";
import {
  discoverTencentSmartCandidates,
  smartVersionConflict,
  parseSmartTitle,
  hasExplicitSmartRelationship,
} from "./smart-match-title";
import { hasTimedDiscoveryChain } from "./smart-match-discovery";
import { composeCandidatePieces, type SmartComposeCandidate } from "./smart-compose-evidence";
export type { SmartComposeCandidate } from "./smart-compose-evidence";

/** A source cover can concatenate multiple works; title anchors establish each work's independent scope. */
export function composeTencentSmartMatch(
  work: SmartMatchWork,
  candidates: SmartComposeCandidate[],
): SmartMatchResult | undefined {
  if (!work.episodes.length) return;
  const related = discoverTencentSmartCandidates(work, candidates).filter(
    (candidate) =>
      !smartVersionConflict(work, candidate) &&
      !(
        work.tmdbId &&
        candidate.tmdbId &&
        work.tmdbId !== candidate.tmdbId &&
        [candidate.title, ...candidate.aliases].some((title) =>
          [work.title, ...(work.aliases ?? [])].some(
            (source) => parseSmartTitle(title).full === parseSmartTitle(source).full,
          ),
        )
      ),
  );
  const pieces = related
    .filter(
      (candidate) =>
        related.some((item) => hasExplicitSmartRelationship(work, item)) || hasTimedDiscoveryChain(work, candidate),
    )
    .flatMap((candidate) => composeCandidatePieces(work, candidate) ?? [])
    .sort((a, b) => a.sourceStart - b.sourceStart || a.sourceEnd - b.sourceEnd || a.libraryItemId - b.libraryItemId);
  if (!pieces.length) return;
  const unknown = (reason: string): SmartMatchResult => ({
    state: "ambiguous",
    confidence: "medium",
    method: "cross_work_pending",
    reason,
    evidence: pieces.flatMap((piece) => piece.evidence).slice(0, 12),
    candidates: [],
  });
  for (let index = 1; index < pieces.length; index++)
    if (pieces[index].sourceStart <= pieces[index - 1].sourceEnd)
      return unknown("多个已验证作品片段覆盖相同源集号，系统正在核实不同库存版本");
  if (
    work.episodes.some(
      (episode) =>
        pieces.filter((piece) => episode.number >= piece.sourceStart && episode.number <= piece.sourceEnd).length !== 1,
    )
  )
    return unknown("已上线目录尚有未被可靠作品或季集区间覆盖的部分");
  const first = pieces[0];
  return {
    state: "matched",
    libraryItemId: first.libraryItemId,
    season: first.season,
    episodeOffset: first.episodeOffset,
    segments: pieces.map(({ evidence: _evidence, ...piece }) => piece),
    method: "cross_work_episode_identity",
    confidence: "high",
    evidence: [
      "来源目录由多个作品或分季组成，按独立标题与时长锚点重建编号范围",
      ...pieces.flatMap((piece) => piece.evidence).slice(0, 15),
    ],
    reason: "跨作品季集区间完整覆盖来源已上线正片",
    candidates: [],
  };
}
