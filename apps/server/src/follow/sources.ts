import type { VirtualLibraryItem } from "@emby-task-center/contracts/virtual-library";
import { createFollowEmbySource } from "./emby-source";
import { createFollowTmdbSource, type TmdbFollowWork } from "./tmdb-source";
import type { FollowTmdbCache } from "./tmdb-cache";
import type { FollowWorkSource } from "./source-types";
import { mapSources, sourceInteger, sourceTitle } from "./source-values";
import { groupFollowFamilies, readFollowSeriesPart } from "./series-family";
import { splitFollowWork, type SplitFollowWork } from "./split-follow-work";
import { groupSubtitledFollowSequels } from "./subtitled-sequels";
import { applyAlternateSeasonMappings } from "./alternate-season-mapping";
import { supplementSeasonSchedules } from "./season-schedule-discovery";

export type { FollowWorkSource } from "./source-types";
export { createFollowTmdbCache } from "./tmdb-cache";

export interface FollowSourcesOptions {
  embyBaseUrl?: string;
  embyApiKey?: string;
  tmdbToken?: string;
  tmdbCache?: FollowTmdbCache;
  fetchImpl?: typeof fetch;
}

export interface FollowLoadOptions {
  signal?: AbortSignal;
  identityOverrides?: Readonly<Record<string, number>>;
  checkedDate?: string;
}

type WorkIdentity = {
  source: FollowWorkSource;
  tmdb: TmdbFollowWork | null;
  parts?: SplitFollowWork[];
  omitPrimary?: boolean;
};

function distinctAliases(title: string, names: string[]) {
  const seen = new Set([sourceTitle(title)]);
  return names
    .filter((name) => {
      const key = sourceTitle(name);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 24);
}

function familyPart(detail: TmdbFollowWork) {
  const parts = [detail.title, detail.originalTitle, ...(detail.aliases ?? [])]
    .map(readFollowSeriesPart)
    .flatMap((part) => (part?.order != null ? [part.order] : []));
  const orders = [...new Set(parts)];
  return orders.length === 1 && orders[0]! > 1 ? orders[0] : undefined;
}

function pending(item: VirtualLibraryItem, mediaType: FollowWorkSource["mediaType"]): FollowWorkSource {
  return {
    mediaType,
    itemIds: [item.itemId],
    title: item.name,
    year: item.year,
    tmdbId: null,
    overview: "",
    status: null,
    series: [],
    seasons: [],
    issue: "unmatched",
  };
}

function group(loaded: WorkIdentity[]): WorkIdentity[] {
  const matches = new Map<string, WorkIdentity>();
  const results: WorkIdentity[] = [];
  for (const current of loaded) {
    if (!current.tmdb) {
      results.push(current);
      continue;
    }
    const key = `${current.source.mediaType}:${current.tmdb.id}`;
    const existing = matches.get(key);
    if (!existing) {
      matches.set(key, current);
      results.push(current);
      continue;
    }
    existing.source.itemIds.push(...current.source.itemIds);
    existing.source.series.push(...current.source.series);
    existing.source.aliases = distinctAliases(existing.source.title, [
      ...(existing.source.aliases ?? []),
      ...(current.source.aliases ?? []),
    ]);
    existing.source.issue ??= current.source.issue;
  }
  return results;
}

export function createFollowSources(options: FollowSourcesOptions) {
  return {
    async load(items: VirtualLibraryItem[], loadOptions: FollowLoadOptions = {}): Promise<FollowWorkSource[]> {
      loadOptions.signal?.throwIfAborted();
      const common = { ...options, fetchImpl: options.fetchImpl ?? fetch, signal: loadOptions.signal };
      const emby = createFollowEmbySource(common);
      const tmdb = createFollowTmdbSource(common);
      const works = await mapSources(items, 3, async (item): Promise<WorkIdentity> => {
        const type = item.type.toLowerCase();
        const mediaType = type === "movie" ? "movie" : "tv";
        const source = pending(item, mediaType);
        if (type !== "movie" && type !== "series") return { source, tmdb: null };

        let info: Awaited<ReturnType<typeof emby>>;
        try {
          info = await emby(item, mediaType === "movie" ? "Movie" : "Series");
        } catch {
          loadOptions.signal?.throwIfAborted();
          source.issue = "emby_unavailable";
          return { source, tmdb: null };
        }
        source.title = info.name;
        source.year = info.year;
        source.overview = info.overview;
        const embyNames = [info.name, info.originalTitle, item.name];
        source.aliases = distinctAliases(info.name, embyNames);
        if (info.series) source.series.push(info.series);
        source.issue = info.series?.complete === false ? "emby_unavailable" : "unmatched";

        const overrides = loadOptions.identityOverrides;
        const override =
          overrides && Object.hasOwn(overrides, item.itemId) ? sourceInteger(overrides[item.itemId]) : null;
        const split =
          override == null && mediaType === "tv"
            ? await splitFollowWork(info, source, tmdb, loadOptions.signal)
            : undefined;
        if (split?.omitPrimary) return { source, tmdb: null, ...split };
        const explicit = new Set([...info.providerIds, ...info.pathIds, ...info.episodePathIds]);
        if (override === null && explicit.size > 1) {
          source.issue = "conflict";
          return { source, tmdb: null, ...split };
        }
        const workIds = [...info.providerIds, ...info.pathIds];
        const episodeId = info.episodePathsAgree ? info.episodePathIds.at(0) : undefined;
        const explicitWorkId = override ?? workIds.at(0);
        let id = explicitWorkId ?? episodeId ?? null;
        try {
          if (id === null && info.year !== null) {
            const names = [...new Set([info.name, info.originalTitle].filter(Boolean))];
            const searched = await tmdb.search(mediaType, names, info.year, {
              originalTitle: info.originalTitle,
              firstAirDate: info.premiereDate,
              episodes: info.series?.episodes,
            });
            if (searched.ambiguous || (searched.id !== null && explicit.size && !explicit.has(searched.id))) {
              source.issue = "conflict";
              return { source, tmdb: null };
            }
            id = searched.id;
          }
          if (id === null) return { source, tmdb: null };

          const detail = await tmdb.details(mediaType, id);
          // A marker found exclusively on episode files could be an episode ID. Require the selected
          // series identity/title to support interpreting such a marker as a work-level ID.
          if (
            override === null &&
            workIds.length === 0 &&
            info.episodePathsAgree &&
            !episodeMarkerMatchesSeries(info, detail)
          ) {
            source.issue = "conflict";
            return { source, tmdb: null };
          }
          source.tmdbId = detail.id;
          source.title = detail.title;
          source.aliases = distinctAliases(detail.title, [
            detail.originalTitle,
            ...(detail.aliases ?? []),
            ...embyNames,
          ]);
          source.year = detail.year ?? source.year;
          source.overview = detail.overview || source.overview;
          source.status = detail.status;
          if (source.issue === "unmatched") source.issue = null;
          return { source, tmdb: detail, ...split };
        } catch {
          loadOptions.signal?.throwIfAborted();
          if (explicitWorkId != null) source.detectedTmdbId = explicitWorkId;
          if (source.issue !== "emby_unavailable") source.issue = "tmdb_unavailable";
          return { source, tmdb: null, ...split };
        }
      });
      const catalogs = group(
        works.flatMap(({ parts, omitPrimary, ...primary }) => [...(omitPrimary ? [] : [primary]), ...(parts ?? [])]),
      );
      const familyEntries = catalogs.flatMap(({ source, tmdb: detail }) =>
        detail && source.mediaType === "tv"
          ? [
              {
                id: detail.id,
                title: detail.title,
                originalTitle: detail.originalTitle,
                aliases: detail.aliases,
                localTitles: source.series.map(({ name }) => name),
                year: detail.year,
                firstAirDate: detail.firstAirDate,
                lastAirDate: detail.lastAirDate,
                regularSeasons: detail.seasons.map(({ seasonNumber }) => seasonNumber),
              },
            ]
          : [],
      );
      const families = groupFollowFamilies(familyEntries);
      const subtitledSequels = await groupSubtitledFollowSequels(
        familyEntries,
        families,
        tmdb.credits,
        loadOptions.signal,
      );
      return mapSources(catalogs, 2, async ({ source, tmdb: detail }) => {
        if (!detail || source.mediaType === "movie") return source;
        const family = families.get(detail.id);
        source.family = family ?? subtitledSequels.get(detail.id);
        const part = family && family.order > 1 ? family.order : familyPart(detail);
        if (detail.seasons.length === 1 && part) source.standalonePart = part;
        source.seasons = await tmdb.seasons(detail);
        await applyAlternateSeasonMappings(source, tmdb.episodeGroups);
        if (loadOptions.checkedDate) {
          const deadline = AbortSignal.timeout(10_000);
          const supplementalTmdb = createFollowTmdbSource({
            ...common,
            signal: common.signal ? AbortSignal.any([common.signal, deadline]) : deadline,
          });
          source.seasons = await supplementSeasonSchedules(
            source,
            detail,
            supplementalTmdb,
            loadOptions.checkedDate,
            loadOptions.signal,
          );
        }
        if (source.seasons.some((season) => season.complete === false)) source.issue ??= "tmdb_unavailable";
        return source;
      });
    },
  };
}

function episodeMarkerMatchesSeries(info: { name: string; originalTitle: string }, detail: TmdbFollowWork): boolean {
  function seriesTitle(name: string) {
    return sourceTitle(
      name.replace(/(?:\s*[-–:]?\s*(?:Season\s*\d+|第\s*[\d一二三四五六七八九十百]+\s*季))\s*$/iu, ""),
    );
  }
  const names = new Set([info.name, info.originalTitle].map(seriesTitle).filter(Boolean));
  return [detail.title, detail.originalTitle, ...(detail.aliases ?? [])].some((name) => names.has(seriesTitle(name)));
}
