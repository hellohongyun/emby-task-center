import type { SmartMatchCandidate, SmartMatchResult, SmartMatchWork } from "./smart-match-types";
import {
  discoverTencentSmartCandidates,
  smartVersionConflict,
  smartEntityKeys,
  hasExplicitSmartRelationship,
} from "./smart-match-title";
import { hasTimedDiscoveryChain, timedPremiereDiscovery } from "./smart-match-discovery";
import { alignCandidate, differentKnownPremiereScope, uncertain } from "./smart-match-rules";
export * from "./smart-match-types";
export {
  createTencentSmartCandidateIndex,
  discoverTencentSmartCandidates,
  parseSmartTitle,
  smartEntityKeys,
} from "./smart-match-title";
export function inferTencentSmartMatch(work: SmartMatchWork, candidates: SmartMatchCandidate[]): SmartMatchResult {
  const named = discoverTencentSmartCandidates(work, candidates);
  const related = [
    ...new Set([...named, ...candidates.filter((candidate) => !!work.tmdbId && candidate.tmdbId === work.tmdbId)]),
  ];
  if (!related.length)
    return {
      state: "unmatched",
      confidence: "low",
      method: "none",
      reason: "没有可靠的同作品候选",
      evidence: [],
      candidates: [],
    };
  const compatible = related.filter(
    (candidate) =>
      !smartVersionConflict(work, candidate) && (!work.tmdbId || !candidate.tmdbId || candidate.tmdbId === work.tmdbId),
  );
  if (!compatible.length) return uncertain("同名候选的动画版本、真人版本或可靠身份不同，不能自动关联");
  const direct = compatible.filter(
    (candidate) =>
      (!!work.tmdbId && work.tmdbId === candidate.tmdbId) ||
      smartEntityKeys(work).some((key) => smartEntityKeys(candidate).includes(key)),
  );
  const identityPool = direct.length ? direct : compatible;
  const eligible = identityPool.filter((candidate) => !differentKnownPremiereScope(work, candidate));
  if (!eligible.length) return uncertain("同名作品的全部已知季首播日期均不对应，仍需核实篇章或连续集号");
  const results = eligible.map((candidate) => ({
    candidate,
    result:
      !hasExplicitSmartRelationship(work, candidate) && !hasTimedDiscoveryChain(work, candidate)
        ? (timedPremiereDiscovery(work, candidate) ??
          uncertain("发现前缀别名线索，正在补充分集标题及独立时长以验证作品身份"))
        : alignCandidate(work, candidate),
  }));
  if (identityPool.length < compatible.length)
    for (const entry of results) entry.result.evidence.push("其他候选仅由同组导航召回，优先核实直接作品身份");
  if (eligible.length < identityPool.length)
    for (const entry of results) entry.result.evidence.push("其他候选的全部已知季首播日期不同，且没有连续分集标题支持");
  if (results.length === 1)
    return {
      ...results[0].result,
      candidates:
        results[0].result.state === "matched"
          ? []
          : [
              {
                libraryItemId: results[0].candidate.libraryItemId,
                evidence: results[0].result.evidence,
                reason: results[0].result.reason,
              },
            ],
    };
  return {
    ...uncertain("存在多个兼容的同作品库存，需确认版本或媒体库范围"),
    candidates: results.map(({ candidate, result }) => ({
      libraryItemId: candidate.libraryItemId,
      season: result.state === "matched" ? result.season : undefined,
      episodeOffset: result.state === "matched" ? result.episodeOffset : undefined,
      evidence: result.evidence,
      reason: result.reason,
    })),
  };
}
