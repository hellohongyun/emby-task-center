import { mergeDuplicateSeasonSchedule } from "./duplicate-season-schedule";
import { indexSeasonEvidence } from "./season-evidence";
import { groupEmbySeasons, mapEmbySeason } from "./season-mapping";
import type { FollowSeason, FollowWorkSource } from "./source-types";
import { mapSources, sourceDate, sourceRecord, sourceTitle } from "./source-values";
import { tmdbWorkIdentity } from "./tmdb-alias-search";
import type { createFollowTmdbSource, TmdbFollowWork } from "./tmdb-source";

type ScheduleSource = Pick<ReturnType<typeof createFollowTmdbSource>, "details" | "seasons" | "searchSeasonTitle">;

const genericSeason =
  /^(?:(?:season|series|part|s)?\s*\d+|第?\s*[\d零〇一二两三四五六七八九十百]+\s*[季期部篇]|本篇|正片|正传|完结季|最终季|特[别別]篇)$/iu;
const maxLookups = 10;
const maxCandidateWorks = 4;

function seasonNames(work: TmdbFollowWork, name: string): Set<string> {
  const part = sourceTitle(name);
  const names = new Set([part]);
  for (const title of [work.title, work.originalTitle, ...(work.aliases ?? [])]) {
    const parent = sourceTitle(title);
    if (!parent) continue;
    names.add(parent + part);
    names.add(parent + "之" + part);
  }
  return names;
}

async function readSeasonSchedule(
  primary: FollowSeason,
  work: TmdbFollowWork,
  tmdb: ScheduleSource,
  checkedDate: string,
  signal?: AbortSignal,
): Promise<FollowSeason> {
  const name = primary.name!;
  try {
    const response = sourceRecord(await tmdb.searchSeasonTitle(name));
    if (!Array.isArray(response?.results) || (typeof response.total_pages === "number" && response.total_pages > 1))
      return primary;
    const names = seasonNames(work, name);
    const matchesName = (title: string) => names.has(sourceTitle(title));
    const ids = [
      ...new Set(
        response.results.flatMap((entry) => {
          const match = tmdbWorkIdentity(entry, "tv");
          return match && match.id !== work.id && [match.title, match.originalTitle].some(matchesName)
            ? [match.id]
            : [];
        }),
      ),
    ];
    if (ids.length > maxCandidateWorks) return primary;

    const candidates = await mapSources(ids, 2, async (id) => {
      const detail = await tmdb.details("tv", id);
      signal?.throwIfAborted();
      const [target] = detail.seasons;
      if (
        ![detail.title, detail.originalTitle, ...(detail.aliases ?? [])].some(matchesName) ||
        detail.seasons.length !== 1 ||
        target?.episodeCount !== primary.episodes.length
      )
        return [];
      const seasons = await tmdb.seasons(detail);
      return seasons.map((season) => ({ tmdbId: id, season }));
    });
    return mergeDuplicateSeasonSchedule(primary, candidates.flat(), checkedDate);
  } catch {
    signal?.throwIfAborted();
    return primary;
  }
}

export async function supplementSeasonSchedules(
  source: FollowWorkSource,
  work: TmdbFollowWork,
  tmdb: ScheduleSource,
  checkedDate: string,
  signal?: AbortSignal,
): Promise<FollowSeason[]> {
  const usable = source.seasons.filter(({ complete, name, episodes }) => {
    const normalized = name?.normalize("NFKC").trim() ?? "";
    return (
      complete === true &&
      sourceTitle(normalized).length >= 4 &&
      !genericSeason.test(normalized) &&
      episodes.length >= 3 &&
      episodes.some(({ airDate }) => !airDate)
    );
  });
  if (!usable.length) return source.seasons;

  const catalog = new Map(source.seasons.map((season) => [season.seasonNumber, season]));
  const evidence = indexSeasonEvidence(source.seasons);
  const inLibrary = new Set(
    groupEmbySeasons(source.series.filter(({ complete }) => complete !== false)).map(
      (group) =>
        mapEmbySeason(group, catalog, evidence, undefined, group.series.standalonePart ?? source.standalonePart).season,
    ),
  );
  const targets = usable.filter((season) => {
    const premiere = sourceDate(season.airDate);
    return inLibrary.has(season.seasonNumber) && premiere != null && premiere < checkedDate;
  });
  const enriched = await mapSources(targets.slice(0, maxLookups), 2, (season) =>
    readSeasonSchedule(season, work, tmdb, checkedDate, signal),
  );
  const byNumber = new Map(enriched.map((season) => [season.seasonNumber, season]));
  return source.seasons.map((season) => byNumber.get(season.seasonNumber) ?? season);
}
