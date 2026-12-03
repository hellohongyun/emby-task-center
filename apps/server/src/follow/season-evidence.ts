import { normalizeTitle } from "../library/matcher";
import type { EmbyFollowEpisode, FollowSeason } from "./source-types";
import { sourceTitle } from "./source-values";

const digits = "零一二三四五六七八九";
const chinaDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const seasonPattern =
  /第\s*([0-9零〇一二两三四五六七八九十百]+)\s*季|(?:^|[^\p{L}\p{N}])(?:season\s*|s)(\d{1,3})(?=e\d|[^\p{L}\p{N}]|$)/giu;

function seasonNumber(token: string): number {
  if (/^\d+$/.test(token)) return Number(token);
  const normalized = token.replaceAll("两", "二").replaceAll("〇", "零");
  if (!/[十百]/.test(normalized)) return Number([...normalized].map((digit) => digits.indexOf(digit)).join(""));
  let result = 0;
  let digit = 0;
  for (const symbol of normalized) {
    if (symbol === "百" || symbol === "十") {
      result += (digit || 1) * (symbol === "百" ? 100 : 10);
      digit = 0;
    } else digit = digits.indexOf(symbol);
  }
  return result + digit;
}

export function seasonHints(value: string | null): number[] {
  const matches = [...(value ?? "").normalize("NFKC").matchAll(seasonPattern)]
    .map((match) => seasonNumber(match[1] ?? match[2] ?? ""))
    .filter((number) => number > 0);
  return [...new Set(matches)];
}

export function pathParts(path: string | null): string[] {
  return (path ?? "").split(/[\\/]/).filter(Boolean);
}

export function dateOnly(value: string | null): string | null {
  const date = value?.match(/^\d{4}-\d{2}-\d{2}(?=$|T)/)?.[0];
  if (!date) return null;
  const milliseconds = Date.parse(date);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString().slice(0, 10) === date ? date : null;
}

export function followCheckDate(now: Date): string {
  return chinaDate.format(now);
}

export function titleKey(value: string): string | null {
  const title = value
    .normalize("NFKC")
    .trim()
    .replace(
      /^(?:S\d+E\d+|E(?:P(?:ISODE)?)?\s*\d+|第\s*[\d零一二三四五六七八九十百]+\s*[集话話期])\s*[-：:.、]\s*/i,
      "",
    );
  const key = normalizeTitle(title);
  if (!key || /^(?:s\d+e\d+|e(?:pisode|p)?\d+|第?[\d零一二三四五六七八九十百]+[集话話期]?|正片|上集|下集)$/iu.test(key))
    return null;
  return /^\d+$/.test(key) ? null : key;
}

interface EpisodeIdentity {
  season: number;
  number: number;
}

export interface SeasonAlignment {
  season: number;
  offset: number;
  titles: number;
  dates: number;
  ids: number;
  overviews: number;
  anchors: number;
}

interface CatalogIndex {
  titles: Map<string, EpisodeIdentity | null>;
  dates: Map<string, EpisodeIdentity | null>;
  ids: Map<number, EpisodeIdentity | null>;
  overviews: Map<string, EpisodeIdentity | null>;
}

export function overviewKey(value: string | undefined): string {
  if (!value || value.length > 4000) return "";
  const key = sourceTitle(value);
  return key.length >= 24 ? key : "";
}

function addUnique<T>(index: Map<T, EpisodeIdentity | null>, key: T, identity: EpisodeIdentity): void {
  index.set(key, index.has(key) ? null : identity);
}

export function indexSeasonEvidence(seasons: FollowSeason[]): CatalogIndex {
  const titles = new Map<string, EpisodeIdentity | null>();
  const dates = new Map<string, EpisodeIdentity | null>();
  const ids = new Map<number, EpisodeIdentity | null>();
  const overviews = new Map<string, EpisodeIdentity | null>();
  for (const season of seasons) {
    if (season.complete === false) continue;
    for (const episode of season.episodes) {
      const identity = { season: season.seasonNumber, number: episode.number };
      const title = titleKey(episode.name);
      const date = dateOnly(episode.airDate);
      const overview = overviewKey(episode.overview);
      if (title) addUnique(titles, title, identity);
      if (date) addUnique(dates, date, identity);
      if (episode.tmdbEpisodeId) addUnique(ids, episode.tmdbEpisodeId, identity);
      if (overview) addUnique(overviews, overview, identity);
    }
  }
  return { titles, dates, ids, overviews };
}

function directEpisodeMatches(episode: EmbyFollowEpisode, catalog: CatalogIndex) {
  return {
    id: episode.tmdbEpisodeId ? catalog.ids.get(episode.tmdbEpisodeId) : undefined,
    overview: catalog.overviews.get(overviewKey(episode.overview)),
  };
}

export function conflictingEpisodeSeasons(
  episode: EmbyFollowEpisode,
  catalog: CatalogIndex,
  season: number,
  start: number,
  end: number,
): number[] {
  const { id, overview } = directEpisodeMatches(episode, catalog);
  return [id, overview].flatMap((match) =>
    match && (match.season !== season || match.number < start || match.number > end) ? [match.season] : [],
  );
}

export function independentSeasonAlignments(episodes: EmbyFollowEpisode[], catalog: CatalogIndex): SeasonAlignment[] {
  const alignments = new Map<
    string,
    {
      season: number;
      offset: number;
      titles: Set<number>;
      dates: Set<number>;
      ids: Set<number>;
      overviews: Set<number>;
      anchors: Set<number>;
    }
  >();
  for (const episode of episodes) {
    if (episode.number == null || !Number.isSafeInteger(episode.number) || episode.number <= 0) continue;
    const title = titleKey(episode.name);
    const date = dateOnly(episode.airDate);
    const titleMatch = title ? catalog.titles.get(title) : null;
    const dateMatch = date ? catalog.dates.get(date) : null;
    const { id, overview } = directEpisodeMatches(episode, catalog);
    const matches = [id, overview, titleMatch, dateMatch].filter((match) => match != null);
    const expected = matches[0];
    if (!expected) continue;
    if (matches.some(({ season, number }) => season !== expected.season || number !== expected.number)) continue;
    const offset = episode.number - expected.number;
    const key = `${expected.season}:${offset}`;
    const alignment = alignments.get(key) ?? {
      season: expected.season,
      offset,
      titles: new Set<number>(),
      dates: new Set<number>(),
      ids: new Set<number>(),
      overviews: new Set<number>(),
      anchors: new Set<number>(),
    };
    if (titleMatch) alignment.titles.add(expected.number);
    if (dateMatch) alignment.dates.add(expected.number);
    if (id) alignment.ids.add(expected.number);
    if (overview) alignment.overviews.add(expected.number);
    alignment.anchors.add(expected.number);
    alignments.set(key, alignment);
  }
  return [...alignments.values()].map(({ season, offset, titles, dates, ids, overviews, anchors }) => ({
    season,
    offset,
    titles: titles.size,
    dates: dates.size,
    ids: ids.size,
    overviews: overviews.size,
    anchors: anchors.size,
  }));
}
