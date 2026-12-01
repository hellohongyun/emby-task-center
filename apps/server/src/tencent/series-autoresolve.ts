import type { TencentAnimeMatch } from "@emby-task-center/contracts/tencent-anime";
import { matchTencentWork, type InventoryCandidate, type createTencentMatchIndex } from "./match";
import { parseSmartTitle } from "./smart-match-title";
import type { StoredWork } from "./store";

/** Only an already verified cover/season may anchor a new missing season of the same Series. */
export function resolveTencentSeriesAnchors(
  works: StoredWork[],
  matches: TencentAnimeMatch[],
  inventory: InventoryCandidate[],
  index: ReturnType<typeof createTencentMatchIndex>,
) {
  const positions = new Map(works.map((work, position) => [work.details.id, position]));
  const byItem = new Map(inventory.map((item) => [item.libraryItemId, item]));
  for (const [position, work] of works.entries()) {
    if (
      work.details.category === "variety" ||
      work.binding.mode !== "auto" ||
      matches[position].state === "matched" ||
      !parseSmartTitle(work.details.title).season
    )
      continue;
    const related = new Set(work.details.relatedWorks?.map((item) => item.id));
    for (const neighbour of works)
      if (neighbour.details.relatedWorks?.some((item) => item.id === work.details.id))
        related.add(neighbour.details.id);
    const anchors = [...related].flatMap((id) => {
      const at = positions.get(id);
      if (at == null) return [];
      const other = works[at],
        match = matches[at],
        item = byItem.get(match.libraryItemId ?? -1);
      const sourceSeason = parseSmartTitle(other.details.title).season;
      if (
        other.detailError ||
        !other.details.episodesComplete ||
        !other.details.episodes.length ||
        match.state !== "matched" ||
        match.seasonMissing ||
        !match.season ||
        match.targetType === "movie" ||
        (sourceSeason != null && sourceSeason !== match.season) ||
        !item?.embyItemId ||
        !item.valid ||
        (match.mode === "auto" && match.confidence !== "high")
      )
        return [];
      return [
        {
          season: sourceSeason ?? match.season,
          embyItemId: item.embyItemId,
          tmdbId: item.tmdbId ?? undefined,
          premiereDate: other.details.premiereDate,
        },
      ];
    });
    if (!anchors.length) continue;
    index.verifiedRelatedSeasons.set(work.details.id, anchors);
    matches[position] = matchTencentWork(work, inventory, [], index);
  }
}
