import type { EmbyFollowItem } from "./emby-source";
import { independentSeasonAlignments, indexSeasonEvidence } from "./season-evidence";
import type { EmbyFollowEpisode, FollowSeason } from "./source-types";
import { mapSources, sourcePathIds } from "./source-values";
import type { createFollowTmdbSource, TmdbFollowWork } from "./tmdb-source";

interface SplitSeasonCandidate {
  localSeason: number;
  id: number;
  episodes: EmbyFollowEpisode[];
}

export interface SplitSeasonCatalogue {
  localSeason: number;
  tmdb: TmdbFollowWork;
  episodes: EmbyFollowEpisode[];
  seasons: FollowSeason[];
}

function candidatesFromInventory(episodes: EmbyFollowEpisode[], primaryTmdbId: number): SplitSeasonCandidate[] {
  const grouped = new Map<number, EmbyFollowEpisode[]>();
  for (const episode of episodes) {
    const season = episode.seasonNumber;
    if (!season || !Number.isSafeInteger(season) || season < 1) continue;
    const group = grouped.get(season) ?? [];
    group.push(episode);
    grouped.set(season, group);
  }

  const candidates: SplitSeasonCandidate[] = [];
  const appearances = new Map<number, number>();
  for (const [number, group] of grouped) {
    const markers = group.map(({ path }) => sourcePathIds(path).filter((id) => id !== primaryTmdbId));
    const distinct = new Set(markers.flat());
    for (const id of distinct) appearances.set(id, (appearances.get(id) ?? 0) + 1);
    if (distinct.size !== 1 || markers.some((ids) => ids.length !== 1)) continue;
    const numbers = new Set(group.map((episode) => episode.number));
    if (numbers.has(null) || numbers.size < 2) continue;
    candidates.push({ localSeason: number, id: [...distinct][0]!, episodes: group });
  }
  return candidates.filter((candidate) => appearances.get(candidate.id) === 1);
}

function alignsWithCatalogue(episodes: EmbyFollowEpisode[], season: FollowSeason): boolean {
  if (season.complete !== true) return false;
  const candidates = independentSeasonAlignments(episodes, indexSeasonEvidence([season])).filter(
    (evidence) => evidence.anchors >= 2,
  );
  const alignment = candidates.length === 1 ? candidates[0] : undefined;
  if (!alignment) return false;
  const { offset, anchors, titles, dates, ids, overviews } = alignment;
  if (offset !== 0 && anchors < 3) return false;
  if (!(ids >= 2 || overviews >= 2 || titles >= 3 || (titles >= 2 && dates >= 1) || (titles >= 1 && dates >= 3)))
    return false;

  const numbers = new Set(season.episodes.map((episode) => episode.number));
  return episodes.every(({ number, endNumber }) => {
    if (number == null || !Number.isSafeInteger(number)) return false;
    const end = endNumber ?? number;
    if (!Number.isSafeInteger(end) || end < number || end - number >= numbers.size) return false;
    for (let index = number; index <= end; index++) if (!numbers.has(index - offset)) return false;
    return true;
  });
}

/** Look up only explicit, consistent season IDs present in the selected Emby inventory. */
export async function discoverSplitSeasonCatalogs({
  info,
  primaryTmdbId,
  tmdb,
  signal,
}: {
  info: EmbyFollowItem;
  primaryTmdbId: number;
  tmdb: Pick<ReturnType<typeof createFollowTmdbSource>, "details" | "seasons">;
  signal?: AbortSignal;
}): Promise<SplitSeasonCatalogue[]> {
  signal?.throwIfAborted();
  if (!info.series || info.series.complete === false) return [];
  const candidates = candidatesFromInventory(info.series.episodes, primaryTmdbId);
  if (candidates.length > 12) return [];
  const results = await mapSources(candidates, 2, async ({ localSeason, id, episodes }) => {
    signal?.throwIfAborted();
    try {
      const detail = await tmdb.details("tv", id);
      signal?.throwIfAborted();
      if (detail.id !== id || detail.seasons.length !== 1) return null;
      const seasons = await tmdb.seasons(detail);
      signal?.throwIfAborted();
      const season = seasons.length === 1 ? seasons[0] : undefined;
      if (!season || season.seasonNumber !== detail.seasons[0]!.seasonNumber || !alignsWithCatalogue(episodes, season))
        return null;
      return { localSeason, tmdb: detail, episodes, seasons };
    } catch {
      signal?.throwIfAborted();
      return null;
    }
  });
  return results.filter((part): part is SplitSeasonCatalogue => part !== null);
}
