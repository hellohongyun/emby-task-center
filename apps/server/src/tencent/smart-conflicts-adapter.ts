import type { TencentAnimeMatch } from "@emby-task-center/contracts/tencent-anime";
import type { InventoryCandidate } from "./match";
import type { StoredWork } from "./store";
import { smartWorkOf } from "./identity-cache";
import { detectTencentSmartMatchConflicts } from "./smart-match-conflicts";

export function checkTencentSeriesConflicts(
  works: StoredWork[],
  matches: TencentAnimeMatch[],
  inventory: InventoryCandidate[],
) {
  const positions: number[] = [];
  const entries = works.flatMap((work, index) => {
    const match = matches[index];
    if (match.mode !== "auto" || match.targetType === "movie" || match.state !== "matched" || match.episodeCoverage)
      return [];
    positions.push(index);
    return [
      {
        sourceId: work.details.id,
        work: smartWorkOf(work),
        candidate: inventory.find((item) => item.libraryItemId === match.libraryItemId),
        result: {
          state: "matched" as const,
          libraryItemId: match.libraryItemId!,
          season: match.season ?? undefined,
          episodeOffset: match.episodeOffset,
          segments: match.segments,
          evidence: match.evidence ?? [],
          confidence: match.confidence ?? ("high" as const),
          method: match.method ?? "auto",
          reason: match.reason ?? "",
          candidates: [],
        },
      },
    ];
  });
  for (const [index, entry] of detectTencentSmartMatchConflicts(entries).entries()) {
    if (entry.result.state !== "ambiguous") continue;
    const match = matches[positions[index]];
    match.state = "ambiguous";
    match.confidence = entry.result.confidence;
    match.reason = entry.result.reason;
    match.method = entry.result.method;
    match.evidence = entry.result.evidence;
  }
}
