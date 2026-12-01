import type { TencentAnimeMatch, TencentMatchCandidate } from "@emby-task-center/contracts/tencent-anime";
import type { StoredWork } from "./store";
import { resolveTencentSegments } from "./mapping";
import type { SmartContentKind, SmartSeasonEvidence } from "./smart-match-types";
import type { LogicalInventoryMapping } from "./logical-inventory";
import { createTencentSmartCandidateIndex } from "./smart-match-title";
import { matchTencentSeriesSmart } from "./smart-adapter";
import { matchTencentPeriods, usesTencentPeriods } from "./period-match";

export interface InventoryCandidate extends TencentMatchCandidate {
  inventoryScannedAt?: number;
  identityFetchedAt?: number;
  identityInventoryComplete?: boolean;
  remoteInventory?: Array<{
    season: number;
    number: number;
    title?: string | null;
    durationSeconds?: number | null;
    airDate?: string | null;
    embyItemId?: string;
  }>;
  logicalIssues?: Array<{ season: number; number: number; status: "incomplete" | "unknown"; reason: string }>;
  logicalMappings?: LogicalInventoryMapping[];
  contentKind?: SmartContentKind;
  seasonDetails?: SmartSeasonEvidence[];
  episodes: Array<{ season: number | null; number: number | null }>;
  aliases: string[];
  valid: boolean;
  freshnessIssue?: string | null;
}
export interface MovieIdentity {
  tmdbId?: number | null;
  valid?: boolean;
  libraryItemId?: number;
  rootId?: number;
  mediaType?: "movie" | "unknown";
  title: string;
  year: number | null;
  aliases: string[];
}
const normalize = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s·:：,，。!！?？\-—_《》「」]/g, "");
export const normalizeTencentTitle = normalize;

export function createTencentMatchIndex(
  items: InventoryCandidate[],
  movies: MovieIdentity[],
  works: StoredWork[] = [],
  now = Date.now(),
) {
  const names = new Map<string, InventoryCandidate[]>();
  const tmdb = new Map<number, InventoryCandidate[]>();
  const movieNames = new Map<string, Set<number | null>>();
  const movieItems = new Map<string, MovieIdentity[]>();
  for (const item of items) {
    for (const title of new Set([item.title, ...item.aliases].map(normalize).filter(Boolean))) {
      const bucket = names.get(title) ?? [];
      bucket.push(item);
      names.set(title, bucket);
    }
    if (item.tmdbId) {
      const bucket = tmdb.get(item.tmdbId) ?? [];
      bucket.push(item);
      tmdb.set(item.tmdbId, bucket);
    }
  }
  for (const movie of movies)
    for (const title of new Set([movie.title, ...movie.aliases].map(normalize).filter(Boolean))) {
      const years = movieNames.get(title) ?? new Set<number | null>();
      years.add(movie.year);
      movieNames.set(title, years);
      const candidates = movieItems.get(title) ?? [];
      candidates.push(movie);
      movieItems.set(title, candidates);
    }
  return {
    names,
    tmdb,
    movieNames,
    movieItems,
    smart: createTencentSmartCandidateIndex(items),
    sourceWorks: new Map(works.map((work) => [work.details.id, work])),
    now,
    verifiedRelatedSeasons: new Map<
      string,
      Array<{ season: number; embyItemId?: string; tmdbId?: number; premiereDate?: string | null }>
    >(),
  };
}
type TencentMatchIndex = ReturnType<typeof createTencentMatchIndex>;

export { readTencentInventory, hydrateTencentEpisodes } from "./inventory-read";

export function publicCandidate(item: InventoryCandidate): TencentMatchCandidate {
  const { mediaType, rootId, libraryItemId, embyItemId, title, year, tmdbId, rootName, seasons } = item;
  return { mediaType, rootId, libraryItemId, embyItemId, title, year, tmdbId, rootName, seasons };
}

export function matchTencentWork(
  work: StoredWork,
  inventory: InventoryCandidate[],
  movies: MovieIdentity[] = [],
  index?: TencentMatchIndex,
): TencentAnimeMatch {
  const binding = work.binding;
  const base: TencentAnimeMatch = {
    mode: binding.mode,
    state: "unmatched",
    libraryItemId: null,
    embyItemId: null,
    title: null,
    season: null,
    episodeOffset: binding.episodeOffset,
    candidates: [],
    reason: null,
  };
  if (binding.mode === "ignored") return base;
  if (binding.mode === "manual" && binding.segments?.length) {
    if (usesTencentPeriods(work))
      return { ...base, state: "ambiguous", reason: "综艺按期号与日期自动核验，不能将日期或期号作为分集偏移区间" };
    return resolveTencentSegments(binding, inventory);
  }
  const titleKey = normalize(work.details.title);
  const movieYears = index?.movieNames.get(titleKey);
  if (
    binding.mode === "auto" &&
    !work.details.tmdbId &&
    (index
      ? !!movieYears && (work.details.year == null || movieYears.has(null) || movieYears.has(work.details.year))
      : movies.some(
          (item) =>
            [item.title, ...item.aliases].some((title) => normalize(title) === normalize(work.details.title)) &&
            (work.details.year == null || item.year == null || item.year === work.details.year),
        ))
  )
    return { ...base, state: "ambiguous", reason: "库存中存在同名电影或未确认类型的条目，请先核实作品类型与季集对应" };
  if (binding.mode === "auto") return matchTencentSeriesSmart(work, inventory, index);
  const scoped = inventory.filter((item) => binding.rootId == null || item.rootId === binding.rootId);
  let candidates = scoped.filter((item) =>
    binding.embyItemId ? item.embyItemId === binding.embyItemId : item.libraryItemId === binding.libraryItemId,
  );
  if (!candidates.length && binding.tmdbId)
    candidates = scoped.filter(
      (item) =>
        item.tmdbId === binding.tmdbId &&
        normalize(item.title) === normalize(binding.title ?? "") &&
        item.year === binding.year,
    );
  base.candidates = candidates.map(publicCandidate);
  if (!candidates.length)
    return {
      ...base,
      state: "unavailable",
      reason: "绑定的 Emby 作品已不可用，请重新关联",
    };
  if (candidates.length !== 1)
    return { ...base, state: "ambiguous", reason: "存在多个同名或相同身份的作品，请选择关联" };
  const candidate = candidates[0];
  if (!candidate.embyItemId)
    return { ...base, state: "unavailable", reason: "旧库存缺少剧集身份，请先重新扫描 Emby 媒体库" };
  const season = binding.season ?? null;
  if (season == null || !candidate.seasons.includes(season))
    return { ...base, state: "ambiguous", reason: "需要确认 Emby 分季及集数偏移" };
  if (!candidate.valid) return { ...base, state: "unavailable", reason: "关联媒体库尚未完成有效扫描" };
  if (usesTencentPeriods(work)) return matchTencentPeriods(work, candidates, index?.now ?? Date.now(), season);
  return {
    ...base,
    state: "matched",
    libraryItemId: candidate.libraryItemId,
    embyItemId: candidate.embyItemId,
    title: candidate.title,
    season,
    candidates: [],
  };
}
