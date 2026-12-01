import type { TencentAnimeMatch, TencentEpisode } from "@emby-task-center/contracts/tencent-anime";
import type { InventoryCandidate } from "./match";
import { hasFreshTencentInventory, tencentLocalEpisodes } from "./live-inventory";

export function logicalEpisodeCoverage(
  episode: TencentEpisode,
  match: TencentAnimeMatch,
  selected: InventoryCandidate[],
  present: boolean,
  now: number,
) {
  const direct = match.episodeCoverage?.find((entry) => entry.sourceId === episode.id);
  if (direct) return direct.state;
  if (match.episodeCoverage) return "unknown";
  const segment = match.segments?.find(
    (entry) => episode.number >= entry.sourceStart && (entry.sourceEnd == null || episode.number <= entry.sourceEnd),
  );
  const targets = segment ? selected.filter((item) => item.libraryItemId === segment.libraryItemId) : selected;
  const season = segment?.season ?? match.season,
    number = episode.number + (segment?.episodeOffset ?? match.episodeOffset);
  const issues = targets.flatMap(
    (item) => item.logicalIssues?.filter((issue) => issue.season === season && issue.number === number) ?? [],
  );
  const proven = targets.some(
    (item) =>
      item.valid &&
      !item.logicalIssues?.some((issue) => issue.season === season && issue.number === number) &&
      tencentLocalEpisodes(item, now).some((local) => local.season === season && local.number === number),
  );
  if (
    (!proven && issues.some((issue) => issue.status === "unknown")) ||
    (episode.parts?.length &&
      targets.length &&
      !targets.some(
        (item) =>
          item.valid &&
          hasFreshTencentInventory(item, now) &&
          (!present ||
            item.logicalMappings?.some(
              (mapping) => mapping.season === season && mapping.logicalNumber === number && mapping.confirmedByRemote,
            )),
      ))
  )
    return "unknown";
  if (!proven && issues.length) return "absent";
  return present ? "present" : "absent";
}
