import type { TmdbMediaType, TmdbSeason } from "../tmdb/client";
import { parseSeasonMetadata } from "../tmdb/episode-metadata";
import type { FollowSeason } from "./source-types";
import type { FollowTmdbCache } from "./tmdb-cache";
import { readTmdbEpisodeGroups, type FollowAlternateOrder } from "./tmdb-episode-groups";
import { createFollowTmdbRequest } from "./tmdb-transport";
import {
  searchTmdbAliases,
  tmdbAlternativeTitles,
  tmdbWorkIdentity,
  type TmdbAliasEvidence,
} from "./tmdb-alias-search";
import { mapSources, sourceDate, sourceInteger, sourceRecord, sourceText } from "./source-values";

export interface TmdbFollowWork {
  id: number;
  title: string;
  originalTitle: string;
  aliases?: string[];
  firstAirDate?: string | null;
  lastAirDate?: string | null;
  year: number | null;
  overview: string;
  status: string | null;
  seasons: TmdbSeason[];
}

function remember<T>(cache: Map<string, Promise<T>>, key: string, read: () => Promise<T>): Promise<T> {
  const found = cache.get(key);
  if (found) return found;
  const pending = read();
  cache.set(key, pending);
  return pending;
}

export function createFollowTmdbSource(options: {
  tmdbToken?: string;
  tmdbCache?: FollowTmdbCache;
  fetchImpl: typeof fetch;
  signal?: AbortSignal;
}) {
  const detailsCache = new Map<string, Promise<TmdbFollowWork>>();
  const seasonCache = new Map<string, Promise<FollowSeason>>();
  const searchCache = new Map<string, Promise<unknown>>();
  const creditsCache = new Map<string, Promise<unknown>>();
  const episodeGroupsCache = new Map<string, Promise<FollowAlternateOrder[]>>();
  const shared = options.tmdbToken ? options.tmdbCache?.scope(options.tmdbToken) : undefined;
  const request = createFollowTmdbRequest({
    token: options.tmdbToken ?? "",
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  function get(path: string, parameters: Record<string, string> = {}) {
    options.signal?.throwIfAborted();
    if (!options.tmdbToken) throw new Error("tmdb_follow_not_configured");
    return request(path, new URLSearchParams({ language: "zh-CN", ...parameters }));
  }

  function details(type: TmdbMediaType, id: number): Promise<TmdbFollowWork> {
    const key = `${type}:${id}`;
    return remember(detailsCache, key, async () => {
      const cached = shared?.getWork(key);
      if (cached) return cached;
      const payload = await get(`/${type}/${id}`, { append_to_response: "alternative_titles" });
      const value = sourceRecord(payload);
      const identified = tmdbWorkIdentity(payload, type);
      if (!value || !identified || identified.id !== id) throw new Error("tmdb_follow_wrong_work");
      const work: TmdbFollowWork = {
        ...identified,
        aliases: tmdbAlternativeTitles(type, value.alternative_titles),
        lastAirDate: type === "tv" ? sourceDate(value.last_air_date) : null,
        overview: sourceText(value.overview),
        status: sourceText(value.status) || null,
        seasons: type === "tv" ? parseSeasonMetadata(payload).filter((season) => season.seasonNumber > 0) : [],
      };
      options.signal?.throwIfAborted();
      shared?.putWork(key, work);
      return work;
    });
  }

  function search(type: TmdbMediaType, names: string[], year: number, evidence?: TmdbAliasEvidence) {
    return searchTmdbAliases({
      type,
      names,
      year,
      evidence,
      readSearch: (name, includeEpisodeYears) =>
        remember(searchCache, JSON.stringify([type, name, year, includeEpisodeYears]), () =>
          get(`/search/${type}`, {
            query: name,
            include_adult: "false",
            [type === "movie" || includeEpisodeYears ? "year" : "first_air_date_year"]: String(year),
          }),
        ),
      readDetails: (id) => details(type, id),
      readSeason: season,
    });
  }

  function season(id: number, target: TmdbSeason): Promise<FollowSeason> {
    const { seasonNumber, name } = target;
    const key = JSON.stringify([id, seasonNumber, name, target.airDate, target.episodeCount]);
    return remember(seasonCache, key, async () => {
      const cached = shared?.getSeason(key);
      if (cached) return cached;
      const result: FollowSeason = { seasonNumber, name, airDate: target.airDate, episodes: [] };
      try {
        const payload = sourceRecord(await get(`/tv/${id}/season/${seasonNumber}`));
        if (!payload || payload.season_number !== seasonNumber || !Array.isArray(payload.episodes))
          throw new Error("tmdb_follow_invalid_season");
        const seen = new Set<number>();
        result.episodes = payload.episodes.map((value) => {
          const episode = sourceRecord(value);
          const number = sourceInteger(episode?.episode_number);
          if (
            !episode ||
            number === null ||
            seen.has(number) ||
            (episode.season_number != null && episode.season_number !== seasonNumber)
          )
            throw new Error("tmdb_follow_invalid_episode");
          seen.add(number);
          return {
            number,
            name: sourceText(episode.name),
            airDate: sourceDate(episode.air_date),
            overview: sourceText(episode.overview),
            tmdbEpisodeId: sourceInteger(episode.id) ?? undefined,
          };
        });
        result.complete = result.episodes.length >= target.episodeCount;
      } catch {
        options.signal?.throwIfAborted();
        result.complete = false;
      }
      options.signal?.throwIfAborted();
      shared?.putSeason(key, result);
      return result;
    });
  }

  return {
    details,
    search,
    searchSeasonTitle: (title: string) =>
      remember(searchCache, title, () => get("/search/tv", { query: title, include_adult: "false" })),
    credits: (id: number) =>
      remember(creditsCache, String(id), () => get(`/tv/${id}/aggregate_credits`, { language: "en-US" })),
    async episodeGroups(id: number) {
      options.signal?.throwIfAborted();
      return remember(episodeGroupsCache, String(id), () => readTmdbEpisodeGroups(id, get, options.signal));
    },
    seasons: (work: TmdbFollowWork) => mapSources(work.seasons, 3, (target) => season(work.id, target)),
  };
}
