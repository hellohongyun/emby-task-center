import {
  conflictingEpisodeSeasons,
  independentSeasonAlignments,
  indexSeasonEvidence,
  pathParts,
} from "./season-evidence";
import { groupEmbySeasons, mapEmbySeason, type LocalSeasonGroup } from "./season-mapping";
import type { FollowWorkSource } from "./source-types";
import type { FollowAlternateOrder } from "./tmdb-episode-groups";

function numberedFiles(group: LocalSeasonGroup): Set<number> | null {
  const numbers = new Set<number>();
  for (const { number, endNumber, path } of group.episodes) {
    if (number == null || (endNumber != null && endNumber !== number)) return null;
    const filename = pathParts(path).at(-1)?.normalize("NFKC") ?? "";
    const hints = [...filename.matchAll(/(?<![\p{L}\p{N}])s(\d{1,3})e(\d{1,5})(?![\p{L}\p{N}])/giu)];
    if (hints.length !== 1 || Number(hints[0]?.[1]) !== group.localSeason || Number(hints[0]?.[2]) !== number)
      return null;
    numbers.add(number);
  }
  return numbers.size >= 3 ? numbers : null;
}

/** Match an official alternate season order to several independently numbered local folders. */
export async function applyAlternateSeasonMappings(
  work: FollowWorkSource,
  loadOrders: (tmdbId: number) => Promise<FollowAlternateOrder[]>,
): Promise<void> {
  if (work.tmdbId == null || work.series.every(({ complete }) => complete === false)) return;
  const catalog = new Map(work.seasons.map((season) => [season.seasonNumber, season]));
  const evidence = indexSeasonEvidence(work.seasons);
  const local = work.series.flatMap((series) => {
    if (series.complete === false) return [];
    const candidates = groupEmbySeasons([series]).flatMap((group) => {
      const season = group.localSeason;
      if (season == null || season < 1 || catalog.has(season)) return [];
      const mapped = mapEmbySeason(group, catalog, evidence, undefined, series.standalonePart ?? work.standalonePart);
      if (mapped.season != null) return [];
      const numbers = numberedFiles(group);
      if (!numbers) return [];
      const competingMetadata = independentSeasonAlignments(group.episodes, evidence).filter(
        ({ anchors, ids, titles, dates }) => anchors >= 2 || ids > 0 || (titles > 0 && dates > 0),
      );
      return [{ group, season, numbers, competingMetadata }];
    });
    return candidates.length >= 3 ? [{ series, candidates }] : [];
  });
  if (!local.length) return;
  const orders = await loadOrders(work.tmdbId);
  const verifiedEpisodes = new Map<string, number>();
  for (const season of work.seasons) {
    if (season.complete === false) continue;
    for (const episode of season.episodes) {
      if (episode.tmdbEpisodeId == null) continue;
      verifiedEpisodes.set(`${season.seasonNumber}:${episode.number}`, episode.tmdbEpisodeId);
    }
  }

  for (const { series, candidates } of local) {
    const options = new Map<number, Set<number>>();
    for (const { groups } of orders) {
      for (const shift of [0, 1]) {
        const confirmed = [];
        const byOrder = new Map(groups.map((group) => [group.order + shift, group]));
        for (const { group, season, numbers, competingMetadata } of candidates) {
          const remote = byOrder.get(season);
          const target = remote?.episodes[0]?.seasonNumber;
          if (!remote || !target || remote.episodes.some((episode) => episode.seasonNumber !== target)) continue;
          if (competingMetadata.some(({ season, offset }) => season !== target || offset !== 0)) continue;
          if (
            remote.episodes.length !== numbers.size ||
            remote.episodes.some(
              ({ number, tmdbEpisodeId }) =>
                !numbers.has(number) || verifiedEpisodes.get(`${target}:${number}`) !== tmdbEpisodeId,
            )
          )
            continue;
          if (
            group.episodes.some(
              (episode) =>
                conflictingEpisodeSeasons(episode, evidence, target, episode.number!, episode.number!).length > 0,
            )
          )
            continue;
          confirmed.push({ season, target, start: Math.min(...numbers) });
        }
        if (confirmed.length < 3 || new Set(confirmed.map(({ start }) => start)).size < 3) continue;
        for (const { season, target } of confirmed) {
          const alternatives = options.get(season) ?? new Set<number>();
          alternatives.add(target);
          options.set(season, alternatives);
        }
      }
    }
    const mapped = [...options].flatMap(([season, options]) =>
      options.size === 1 ? [[season, [...options][0]!] as const] : [],
    );
    if (mapped.length) series.alternateSeasons = new Map(mapped);
  }
}
