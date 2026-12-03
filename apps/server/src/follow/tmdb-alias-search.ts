import type { TmdbMediaType, TmdbSeason } from "../tmdb/client";
import type { FollowSeason } from "./source-types";
import type { TmdbFollowWork } from "./tmdb-source";
import { mapSources, sourceDate, sourceInteger, sourceRecord, sourceText, sourceTitle } from "./source-values";

export interface TmdbAliasEvidence {
  originalTitle?: string;
  firstAirDate?: string | null;
  episodes?: ReadonlyArray<{ name: string; airDate: string | null }>;
}

export function tmdbWorkIdentity(value: unknown, type: TmdbMediaType) {
  const item = sourceRecord(value);
  if (!item || (item.media_type != null && item.media_type !== type)) return null;
  const title = sourceText(type === "movie" ? item.title : item.name);
  const firstAirDate = sourceDate(type === "movie" ? item.release_date : item.first_air_date);
  const id = sourceInteger(item.id);
  if (!title || id === null) return null;
  return {
    id,
    title,
    originalTitle: sourceText(type === "movie" ? item.original_title : item.original_name),
    year: firstAirDate ? Number(firstAirDate.slice(0, 4)) : null,
    firstAirDate,
  };
}

export function tmdbAlternativeTitles(type: TmdbMediaType, value: unknown): string[] {
  const appendix = sourceRecord(value);
  const entries = type === "movie" ? appendix?.titles : appendix?.results;
  if (!Array.isArray(entries)) return [];
  const names = new Map<string, string>();
  for (const entry of entries) {
    const title = sourceText(sourceRecord(entry)?.title);
    const normalized = sourceTitle(title);
    if (normalized && !names.has(normalized)) names.set(normalized, title);
  }
  return [...names.values()];
}

type SearchResult = { id: number | null; ambiguous: boolean };
type Anchor = { title: string; date: string };
type ReadSeason = (id: number, target: TmdbSeason) => Promise<FollowSeason>;
const noResult: SearchResult = { id: null, ambiguous: false };
const uncertain: SearchResult = { id: null, ambiguous: true };
const maxCandidates = 6;

function seasonVariants(names: string[]) {
  return names.flatMap((name) => {
    const match = name
      .normalize("NFKC")
      .match(
        /^(.*?)[\s:：\-–]*(?:\(\s*)?(?:\b(?:S|Season)\s*(\d{1,2})|第\s*([\d一二三四五六七八九十]{1,3})\s*季)\s*\)?$/iu,
      );
    const base = match?.[1]?.trim();
    if (!base || sourceTitle(base).length < 2) return [];
    const ordinal = match?.[2] ?? match?.[3];
    return [{ base, number: ordinal && /^\d+$/.test(ordinal) ? Number(ordinal) : undefined }];
  });
}

function localAnchors(evidence?: TmdbAliasEvidence): Anchor[] {
  const unique = new Map<string, Anchor>();
  for (const episode of evidence?.episodes ?? []) {
    if (/^(?:第\s*[\d一二三四五六七八九十]+\s*[集话話]|(?:episode|ep|e)[\s.]*\d+|\d+)$/iu.test(episode.name.trim()))
      continue;
    const title = sourceTitle(episode.name);
    const date = sourceDate(episode.airDate);
    if (title.length >= 2 && date && !unique.has(title)) unique.set(title, { title, date });
    if (unique.size >= 8) break;
  }
  return [...unique.values()];
}

function selectSeasons(work: TmdbFollowWork, anchors: Anchor[], seasonNumber?: number) {
  const start = anchors.map(({ date }) => date).sort()[0]!;
  const previous = work.seasons
    .filter(({ airDate }) => airDate && airDate <= start)
    .sort((left, right) => right.airDate!.localeCompare(left.airDate!))[0];
  const ordinal = work.seasons.find((season) => season.seasonNumber === seasonNumber);
  return [...new Set([ordinal, previous ?? work.seasons[0]])].filter((season): season is TmdbSeason => !!season);
}

function seasonCorroborates(season: FollowSeason, anchors: Anchor[]) {
  if (!season.complete) return false;
  const matches = anchors.filter(({ title, date }) =>
    season.episodes.some((episode) => sourceDate(episode.airDate) === date && sourceTitle(episode.name) === title),
  );
  return matches.length >= 2 && new Set(matches.map(({ date }) => date)).size >= 2;
}

async function corroborateEpisodes(
  candidates: TmdbFollowWork[],
  anchors: Anchor[],
  readSeason: ReadSeason,
  ordinal?: number,
) {
  if (anchors.length < 2) return null;
  const verified = await mapSources(candidates, 2, async (work) => {
    const seasons = await mapSources(selectSeasons(work, anchors, ordinal), 2, (season) => readSeason(work.id, season));
    return {
      id: work.id,
      proved: seasons.some((season) => seasonCorroborates(season, anchors)),
      incomplete: !seasons.length || seasons.some((season) => !season.complete),
    };
  });
  // An incomplete competitor can hide contradictory evidence. Keep the result pending until reread.
  if (verified.some(({ incomplete }) => incomplete)) return null;
  const confirmed = verified.filter(({ proved }) => proved);
  return confirmed.length === 1 ? confirmed[0]!.id : null;
}

function distinctMetadata(candidates: TmdbFollowWork[], evidence?: TmdbAliasEvidence) {
  const rawDate = sourceDate(evidence?.firstAirDate);
  const rawOriginal = sourceTitle(evidence?.originalTitle ?? "");
  const dates = rawDate ? candidates.filter(({ firstAirDate }) => firstAirDate === rawDate) : [];
  const originals = rawOriginal
    ? candidates.filter(({ originalTitle }) => sourceTitle(originalTitle) === rawOriginal)
    : [];
  if (dates.length === 1 && originals.length === 1 && dates[0] !== originals[0]) return null;
  if (dates.length === 1 && candidates.every(({ firstAirDate }) => firstAirDate)) return dates[0]!.id;
  if (originals.length === 1 && !dates.length && candidates.every(({ originalTitle }) => originalTitle))
    return originals[0]!.id;
  return null;
}

export async function searchTmdbAliases(options: {
  type: TmdbMediaType;
  names: string[];
  year: number;
  evidence?: TmdbAliasEvidence;
  readSearch: (name: string, includeEpisodeYears: boolean) => Promise<unknown>;
  readDetails: (id: number) => Promise<TmdbFollowWork>;
  readSeason: ReadSeason;
}): Promise<SearchResult> {
  const { type, year, evidence, readSearch, readDetails, readSeason } = options;
  const names = [...new Map(options.names.map((name) => [sourceTitle(name), name.trim()])).values()]
    .filter(Boolean)
    .slice(0, 4);
  const variants = type === "tv" ? seasonVariants(names) : [];
  const bases = new Set(variants.map(({ base }) => sourceTitle(base)));
  const originals = names.filter((name) => !bases.has(sourceTitle(name)));
  const usable = new Set(originals.map(sourceTitle).filter(Boolean));

  async function candidatesFor(searchTerms: string[], includeEpisodeYears = false) {
    const candidates = new Set<number>();
    for (const term of searchTerms) {
      const payload = sourceRecord(await readSearch(term, includeEpisodeYears));
      if (!payload || !Array.isArray(payload.results)) throw new Error("tmdb_follow_invalid_search");
      const pages = payload.total_pages === undefined ? 1 : sourceInteger(payload.total_pages, 0);
      if (pages === null || pages > 1 || (pages === 0 && payload.results.length > 0)) return null;
      for (const row of payload.results) {
        const match = tmdbWorkIdentity(row, type);
        if (match?.year != null && (match.year === year || (includeEpisodeYears && match.year <= year))) {
          candidates.add(match.id);
          if (candidates.size > maxCandidates) return null;
        }
      }
    }
    return mapSources([...candidates], 2, readDetails);
  }

  const canonical = await candidatesFor(originals);
  if (canonical === null) return uncertain;
  const matching = canonical.filter(
    (work) =>
      work.year === year &&
      [work.title, work.originalTitle, ...(work.aliases ?? [])].some((title) => usable.has(sourceTitle(title))),
  );
  if (matching.length === 1) return { id: matching[0]!.id, ambiguous: false };
  const anchors = localAnchors(evidence);
  if (matching.length > 1) {
    const id =
      distinctMetadata(matching, evidence) ??
      (type === "tv" ? await corroborateEpisodes(matching, anchors, readSeason) : null);
    return id === null ? uncertain : { id, ambiguous: false };
  }
  if (!variants.length || anchors.length < 2) return noResult;
  const candidates = await candidatesFor([...new Set(variants.map(({ base }) => base))], true);
  if (candidates === null) return uncertain;
  const variantsOfWork = candidates.filter((work) =>
    [work.title, work.originalTitle, ...(work.aliases ?? [])].some((title) => bases.has(sourceTitle(title))),
  );
  const ordinal = variants.length === 1 ? variants[0]?.number : undefined;
  const id = await corroborateEpisodes(variantsOfWork, anchors, readSeason, ordinal);
  return id === null ? noResult : { id, ambiguous: false };
}
