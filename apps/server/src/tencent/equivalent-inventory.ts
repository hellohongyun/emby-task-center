import type { InventoryCandidate } from "./match";
import { inferTencentSmartMatch, type SmartMatchWork, type SmartMatchResult } from "./smart-match";

/** Equal confirmed provider identities may provide union coverage; unrelated series remain separate. */
export function equivalentTencentInventory(
  work: SmartMatchWork,
  candidates: InventoryCandidate[],
  result: SmartMatchResult,
) {
  if (result.state !== "ambiguous" || candidates.length < 2) return;
  const first = candidates[0];
  if (
    !first.tmdbId ||
    first.year == null ||
    candidates.some(
      (item) =>
        item.tmdbId !== first.tmdbId ||
        item.year !== first.year ||
        (item.contentKind && first.contentKind && item.contentKind !== first.contentKind),
    )
  )
    return;
  const results = candidates.map((candidate) => inferTencentSmartMatch(work, [candidate]));
  const selected = results[0];
  if (
    selected.state !== "matched" ||
    selected.segments?.length ||
    results.some(
      (other) =>
        other.state !== "matched" ||
        other.season !== selected.season ||
        other.episodeOffset !== selected.episodeOffset ||
        other.segments?.length,
    )
  )
    return;
  const ordered = [...candidates].sort(
    (a, b) => Number(b.valid) - Number(a.valid) || a.libraryItemId - b.libraryItemId,
  );
  return {
    result: {
      ...selected,
      seasonMissing: results.every((match) => match.seasonMissing),
      libraryItemId: ordered[0].libraryItemId,
      method: "equivalent_inventory",
      evidence: [...selected.evidence, "同一可靠作品身份的多个库存副本已合并覆盖，重复集不重复计数"],
    },
    sources: ordered,
  };
}
