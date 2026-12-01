import type { TencentAnimeMatch, TencentMatchCandidate } from "@emby-task-center/contracts/tencent-anime";
import type { InventoryCandidate, createTencentMatchIndex } from "./match";
import type { StoredWork } from "./store";
import { discoverTencentSmartCandidates, inferTencentSmartMatch } from "./smart-match";
import { smartWorkOf } from "./identity-cache";
import { tencentWorkInventory } from "./work-inventory";
import { equivalentTencentInventory } from "./equivalent-inventory";
import { composeTencentSmartMatch } from "./smart-compose";
import { hasFreshTencentInventory } from "./live-inventory";
import { hasTencentCompanionScope } from "./cross-work-scope";
import { matchTencentPeriods, usesTencentPeriods } from "./period-match";

export function matchTencentSeriesSmart(
  work: StoredWork,
  inventory: InventoryCandidate[],
  index?: ReturnType<typeof createTencentMatchIndex>,
): TencentAnimeMatch {
  const source = {
    ...smartWorkOf(work, index?.sourceWorks),
    verifiedRelatedSeasons: index?.verifiedRelatedSeasons.get(work.details.id),
  };
  const candidates = [
    ...new Set([
      ...discoverTencentSmartCandidates(source, index?.smart ?? inventory),
      ...(work.details.tmdbId
        ? (index?.tmdb.get(work.details.tmdbId) ?? inventory.filter((item) => item.tmdbId === work.details.tmdbId))
        : []),
    ]),
  ];
  if (usesTencentPeriods(work)) return matchTencentPeriods(work, candidates, index?.now ?? Date.now());
  const effective = candidates.map((item) => tencentWorkInventory(work, item, index?.now ?? Date.now()));
  let result = inferTencentSmartMatch(source, effective);
  const composed = composeTencentSmartMatch(
    source,
    effective.filter((item) => hasFreshTencentInventory(item, index?.now ?? Date.now())),
  );
  if (composed && (composed.state === "matched" || result.state !== "matched")) result = composed;
  if (composed?.state !== "matched" && hasTencentCompanionScope(source, effective, result))
    result = {
      state: "ambiguous",
      confidence: "medium",
      method: "cross_work_pending",
      reason: "来源目录超出已识别作品范围，正在自动复核跨作品季集信息",
      evidence: result.evidence,
      candidates: [],
    };
  const equivalent = equivalentTencentInventory(source, effective, result);
  if (equivalent) result = equivalent.result;
  const item = candidates.find((entry) => entry.libraryItemId === result.libraryItemId);
  const recommendations = result.candidates
    .map((suggestion): TencentMatchCandidate | undefined => {
      const candidate = candidates.find((entry) => entry.libraryItemId === suggestion.libraryItemId);
      return candidate
        ? {
            mediaType: "tv",
            rootId: candidate.rootId,
            libraryItemId: candidate.libraryItemId,
            embyItemId: candidate.embyItemId,
            title: candidate.title,
            year: candidate.year,
            tmdbId: candidate.tmdbId,
            rootName: candidate.rootName,
            seasons: candidate.seasons,
            recommendedSeason: suggestion.season,
            recommendedOffset: suggestion.episodeOffset,
            evidence: suggestion.evidence,
          }
        : undefined;
    })
    .filter((entry): entry is TencentMatchCandidate => !!entry);
  return {
    mode: "auto",
    seasonMissing: result.seasonMissing,
    sources: equivalent?.sources.map((item) => ({
      libraryItemId: item.libraryItemId,
      rootId: item.rootId,
      embyItemId: item.embyItemId,
      title: item.title,
      rootName: item.rootName,
    })),
    state: result.state === "matched" && !item?.valid ? "unavailable" : result.state,
    targetType: "series",
    libraryItemId: item?.libraryItemId ?? null,
    embyItemId: item?.embyItemId ?? null,
    title: item?.title ?? null,
    season: result.season ?? null,
    episodeOffset: result.episodeOffset ?? 0,
    evidence: result.evidence,
    confidence: result.confidence,
    method: result.method,
    reason:
      result.state === "matched" && !item?.valid
        ? "关联媒体库尚未完成有效扫描"
        : result.state === "matched"
          ? null
          : result.reason,
    candidates: recommendations,
    segments: result.segments?.map((segment) => {
      const target = candidates.find((candidate) => candidate.libraryItemId === segment.libraryItemId);
      return {
        ...segment,
        embyItemId: target?.embyItemId,
        title: target?.title,
        rootName: target?.rootName,
        available: !!target?.valid && target.seasons.includes(segment.season),
      };
    }),
  };
}
