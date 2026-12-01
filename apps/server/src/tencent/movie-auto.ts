import type { TencentAnimeMatch } from "@emby-task-center/contracts/tencent-anime";
import { normalizeTencentTitle, type createTencentMatchIndex, type InventoryCandidate } from "./match";
import type { StoredWork } from "./store";

export interface TencentAutoMovieDecision {
  expectedTmdbId?: number | null;
  match: TencentAnimeMatch;
  target?: { rootId: number; libraryItemId: number };
}

/** Only an explicit validated feature enables movie inference; a single numbered episode never does. */
export function selectTencentAutoMovie(
  work: StoredWork,
  index: ReturnType<typeof createTencentMatchIndex>,
): TencentAutoMovieDecision | undefined {
  if (work.binding.mode !== "auto" || work.details.category === "tv" || work.details.category === "variety") return;
  const match: TencentAnimeMatch = {
    mode: "auto",
    targetType: "movie",
    state: "ambiguous",
    libraryItemId: null,
    embyItemId: null,
    title: null,
    season: null,
    episodeOffset: 0,
    candidates: [],
    reason: null,
  };
  if (!work.details.feature || !work.details.episodesComplete || work.details.releaseState !== "released")
    return work.details.category === "movie"
      ? { match: { ...match, reason: "正在验证腾讯电影的完整已上线正片，不使用同名剧集代替" } }
      : undefined;
  const key = normalizeTencentTitle(work.details.title);
  if (!Number.isInteger(work.details.year) || !key)
    return { match: { ...match, reason: "腾讯电影年份或标题尚未确认，请手动核实关联" } };
  const compatible = (year: number | null) => year == null || year === work.details.year;
  if ((index.names.get(key) ?? []).some((item) => compatible(item.year)))
    return { match: { ...match, reason: "库存中存在兼容同名剧集，请确认电影与剧集类型" } };
  const names = (index.movieItems.get(key) ?? []).filter((item) => compatible(item.year));
  if (
    names.some(
      (item) => item.mediaType !== "movie" || item.year == null || item.rootId == null || item.libraryItemId == null,
    )
  )
    return { match: { ...match, reason: "同名库存的类型或年份尚未确认，请手动核实" } };
  if (
    names.length > 1 &&
    (!names.every((item) => Number.isInteger(item.tmdbId) && item.tmdbId! > 0) ||
      new Set(names.map((item) => item.tmdbId)).size !== 1)
  )
    return { match: { ...match, reason: "同名同年份电影的 TMDB 身份不同或尚未确认，正在核验库存版本" } };
  const candidate = names.find((item) => item.valid === true) ?? names[0];
  if (!candidate) return { match: { ...match, state: "unmatched", reason: null } };
  if (work.details.tmdbId && candidate.tmdbId && work.details.tmdbId !== candidate.tmdbId)
    return { match: { ...match, reason: "腾讯与 Emby 的电影 TMDB 身份冲突，请手动核实" } };
  return {
    match: {
      ...match,
      state: "matched",
      libraryItemId: candidate.libraryItemId!,
      title: candidate.title,
      ...(names.length > 1
        ? {
            method: "movie_same_identity",
            confidence: "high" as const,
            evidence: ["电影规范名称与年份一致", "多个库存副本共享同一可靠 TMDB 身份", "优先核验有效且新鲜的库存副本"],
          }
        : {}),
    },
    target: { rootId: candidate.rootId!, libraryItemId: candidate.libraryItemId! },
    expectedTmdbId: work.details.tmdbId ?? candidate.tmdbId,
  };
}

export function resolveTencentAutoMovie(
  decision: TencentAutoMovieDecision,
  movies: InventoryCandidate[],
): TencentAnimeMatch {
  if (!decision.target) return decision.match;
  const candidate = movies.find(
    (item) => item.rootId === decision.target!.rootId && item.libraryItemId === decision.target!.libraryItemId,
  );
  if (!candidate)
    return { ...decision.match, state: "ambiguous", reason: "电影库存身份已变化，请刷新媒体库后核实关联" };
  if (decision.expectedTmdbId && candidate.tmdbId && decision.expectedTmdbId !== candidate.tmdbId)
    return { ...decision.match, state: "ambiguous", reason: "腾讯与 Emby 的电影 TMDB 身份冲突，请手动核实" };
  return {
    ...decision.match,
    libraryItemId: candidate.libraryItemId,
    embyItemId: candidate.embyItemId,
    title: candidate.title,
  };
}
