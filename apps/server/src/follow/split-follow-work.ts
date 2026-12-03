import type { EmbyFollowItem } from "./emby-source";
import type { FollowWorkSource } from "./source-types";
import { sourcePathIds } from "./source-values";
import { discoverSplitSeasonCatalogs } from "./split-season-catalogs";
import type { createFollowTmdbSource, TmdbFollowWork } from "./tmdb-source";

export type SplitFollowWork = { source: FollowWorkSource; tmdb: TmdbFollowWork };

export async function splitFollowWork(
  info: EmbyFollowItem,
  source: FollowWorkSource,
  tmdb: ReturnType<typeof createFollowTmdbSource>,
  signal?: AbortSignal,
): Promise<{ parts: SplitFollowWork[]; omitPrimary: boolean }> {
  const series = info.series;
  const primaryIds = [...new Set([...info.providerIds, ...info.pathIds])];
  if (
    !series ||
    series.complete === false ||
    primaryIds.length !== 1 ||
    !info.episodePathIds.some((id) => id !== primaryIds[0])
  )
    return { parts: [], omitPrimary: false };

  let primary: TmdbFollowWork;
  try {
    primary = await tmdb.details("tv", primaryIds[0]!);
  } catch {
    signal?.throwIfAborted();
    return { parts: [], omitPrimary: false };
  }
  const parentSeasons = new Set(primary.seasons.map(({ seasonNumber }) => seasonNumber));
  const verified = (await discoverSplitSeasonCatalogs({ info, primaryTmdbId: primary.id, tmdb, signal })).filter(
    ({ localSeason }) => !parentSeasons.has(localSeason),
  );
  if (!verified.length) return { parts: [], omitPrimary: false };

  const localSeasons = new Set(verified.map(({ localSeason }) => localSeason));
  series.episodes = series.episodes.filter(
    (episode) => episode.seasonNumber == null || !localSeasons.has(episode.seasonNumber),
  );
  info.episodePathIds = [
    ...new Set(
      series.episodes.filter((episode) => episode.seasonNumber !== 0).flatMap((episode) => sourcePathIds(episode.path)),
    ),
  ];
  const parts = verified.map(({ localSeason, tmdb: catalog, episodes, seasons }): SplitFollowWork => ({
    source: {
      mediaType: "tv",
      itemIds: [...source.itemIds],
      title: catalog.title,
      aliases: [...new Set([catalog.originalTitle, ...(catalog.aliases ?? [])])]
        .filter((name) => name && name !== catalog.title)
        .slice(0, 24),
      year: catalog.year,
      tmdbId: catalog.id,
      overview: catalog.overview,
      status: catalog.status,
      series: [{ ...series, episodes, standalonePart: localSeason }],
      seasons,
      issue: null,
    },
    tmdb: catalog,
  }));
  return {
    parts,
    omitPrimary: !series.episodes.some((episode) => episode.seasonNumber !== 0),
  };
}
