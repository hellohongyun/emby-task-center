import type {
  FollowEpisodeDetail,
  FollowLocalSeason,
  FollowSeasonResult,
  FollowSeasonReviewReason,
} from "@emby-task-center/contracts/follow";
import { collectFollowEpisodeDetails, followEpisodeAirDate } from "./episode-details";
import { dateOnly, followCheckDate, indexSeasonEvidence } from "./season-evidence";
import { groupEmbySeasons, mapEmbySeason, mayContainRegularEpisodes, projectEmbyCoverage } from "./season-mapping";
import type { EmbyFollowSeries, FollowSeason } from "./source-types";

function catalogBySeason(seasons: FollowSeason[]): Map<number, FollowSeason> {
  const catalog = new Map<number, FollowSeason>();
  for (const season of seasons) {
    if (!Number.isSafeInteger(season.seasonNumber) || season.seasonNumber <= 0) continue;
    const existing = catalog.get(season.seasonNumber);
    if (existing) {
      catalog.set(season.seasonNumber, { ...existing, complete: false });
      continue;
    }
    const episodes = season.episodes.filter((episode) => Number.isSafeInteger(episode.number) && episode.number > 0);
    const unique = [...new Map(episodes.map((episode) => [episode.number, episode])).values()];
    catalog.set(season.seasonNumber, {
      ...season,
      complete: season.complete !== false && unique.length === season.episodes.length,
      episodes: unique.sort((left, right) => left.number - right.number),
    });
  }
  return catalog;
}

function seasonResult(
  season: FollowSeason,
  checkedDate: string,
  lastDocumentedSeason: number,
  covered: ReadonlySet<number>,
  outsideCatalogCount: number,
  inventoryReasons: ReadonlySet<FollowSeasonReviewReason>,
): FollowSeasonResult {
  const aired: number[] = [];
  const next: { number: number; airDate: string }[] = [];
  let unknownDate = false;
  for (const episode of season.episodes) {
    const date = followEpisodeAirDate(episode);
    if (!date) unknownDate = true;
    else if (date < checkedDate) aired.push(episode.number);
    else next.push({ number: episode.number, airDate: date });
  }
  next.sort((left, right) => left.airDate.localeCompare(right.airDate) || left.number - right.number);
  const missingFromInventory = aired.filter((number) => !covered.has(number));
  const missing = season.complete === false || inventoryReasons.size ? [] : missingFromInventory;
  const seasonAirDate = dateOnly(season.airDate ?? null);
  let status: FollowSeasonResult["status"] = "pending";
  if (missing.length) status = "missing";
  else if (
    season.complete === true &&
    unknownDate &&
    covered.size === season.episodes.length &&
    [...inventoryReasons].every((reason) => reason === "emby_numbers_outside_catalog")
  )
    status = "catalog_complete";
  else if (season.complete !== false && !unknownDate) {
    if (aired.length > 0 && !missingFromInventory.length) status = "complete";
    else if (aired.length === 0 && (next.length > 0 || (seasonAirDate ?? "") >= checkedDate)) status = "upcoming";
    else if (
      !season.episodes.length &&
      !seasonAirDate &&
      !inventoryReasons.size &&
      season.seasonNumber > lastDocumentedSeason
    )
      status = "unscheduled";
  }
  const reviewReasons: FollowSeasonReviewReason[] = [];
  if (status === "pending") {
    if (season.complete === false) reviewReasons.push("tmdb_catalog_unavailable");
    else if (!season.episodes.length) reviewReasons.push("tmdb_no_schedule");
    if (unknownDate) reviewReasons.push("tmdb_missing_air_dates");
    reviewReasons.push(...inventoryReasons);
  }
  if (status === "catalog_complete") reviewReasons.push("tmdb_missing_air_dates", ...inventoryReasons);
  const counts = season.episodes.length ? { catalogEpisodes: season.episodes.length, catalogOwned: covered.size } : {};
  return {
    seasonNumber: season.seasonNumber,
    name: season.name?.trim() || `第 ${season.seasonNumber} 季`,
    status,
    aired: aired.length,
    owned: aired.length - missingFromInventory.length,
    ...counts,
    ...(outsideCatalogCount > 0 ? { outsideCatalogCount } : {}),
    missing,
    nextEpisode: next[0] ?? null,
    ...(status === "upcoming" && !next.length && seasonAirDate ? { premiereDate: seasonAirDate } : {}),
    ...(season.scheduleSource ? { scheduleSource: season.scheduleSource } : {}),
    ...(reviewReasons.length ? { reviewReasons } : {}),
  };
}

export function analyzeFollowSeasons({
  seasons,
  series,
  overrides = {},
  standalonePart,
  now = new Date(),
}: {
  seasons: FollowSeason[];
  series: EmbyFollowSeries[];
  overrides?: Readonly<Record<string, number>>;
  standalonePart?: number;
  now?: Date;
}): {
  seasons: FollowSeasonResult[];
  mappings: FollowLocalSeason[];
  warning: string | null;
  unassignedEpisodes?: FollowEpisodeDetail[];
} {
  const catalog = catalogBySeason(seasons);
  const evidence = indexSeasonEvidence([...catalog.values()]);
  const choices = groupEmbySeasons(series).flatMap((group) => {
    const { series: source, localSeason } = group;
    const manual = localSeason == null ? undefined : overrides[`${source.itemId}:${localSeason}`];
    const choice = mapEmbySeason(group, catalog, evidence, manual, source.standalonePart ?? standalonePart);
    if (
      localSeason === 0 &&
      manual == null &&
      choice.season == null &&
      !choice.affected?.length &&
      !mayContainRegularEpisodes(group)
    )
      return [];
    return [{ group, manual, choice }];
  });
  const localGroups = new Map<number, number>();
  for (const { choice } of choices) {
    if (choice.season != null) localGroups.set(choice.season, (localGroups.get(choice.season) ?? 0) + 1);
  }
  const mappings: FollowLocalSeason[] = [];
  const coverage = new Map<number, Set<number>>();
  const outsideCatalogNumbers = new Map<number, Set<number>>();
  const details = collectFollowEpisodeDetails();
  const seasonReasons = new Map<number, Set<FollowSeasonReviewReason>>();
  const globalReasons = new Set<FollowSeasonReviewReason>();
  function noteUncertainty(reason: FollowSeasonReviewReason, affected: number[] | null) {
    if (!affected) {
      globalReasons.add(reason);
      return;
    }
    for (const number of affected) {
      const reasons = seasonReasons.get(number) ?? new Set<FollowSeasonReviewReason>();
      reasons.add(reason);
      seasonReasons.set(number, reasons);
    }
  }

  for (const { group, manual, choice: proposed } of choices) {
    const { series: source, localSeason } = group;
    const ambiguousOrdinal =
      proposed.ordinal &&
      proposed.season != null &&
      (localGroups.get(proposed.season) ?? 0) > 1 &&
      catalog.size > 1 &&
      group.numberedGroups <= 1;
    const choice = ambiguousOrdinal ? { ...proposed, season: null, offset: null, affected: null } : proposed;
    if (localSeason != null) {
      mappings.push({
        itemId: source.itemId,
        itemName: source.name,
        localSeason,
        tmdbSeason: choice.season,
        manual: manual != null,
      });
    }
    if (choice.season == null || choice.offset == null) {
      noteUncertainty(choice.season == null ? "season_mapping_ambiguous" : "episode_number_conflict", choice.affected);
      const reason = choice.season == null ? "season_unmapped" : "number_conflict";
      for (const episode of group.episodes) details.recordIssue(choice.season, episode, reason);
      continue;
    }
    const expected = catalog.get(choice.season)!;
    const { covered, outsideCatalog, incomplete, conflictingSeasons } = projectEmbyCoverage(
      group,
      expected,
      choice.offset,
      evidence,
      details.trackSeason(choice.season, choice.match ?? "number"),
    );
    const collected = coverage.get(choice.season) ?? new Set<number>();
    for (const number of covered) collected.add(number);
    coverage.set(choice.season, collected);
    if (incomplete) noteUncertainty("episode_number_conflict", [choice.season, ...conflictingSeasons]);
    if (outsideCatalog.size) {
      const numbers = outsideCatalogNumbers.get(choice.season) ?? new Set<number>();
      for (const number of outsideCatalog) numbers.add(number);
      outsideCatalogNumbers.set(choice.season, numbers);
      noteUncertainty("emby_numbers_outside_catalog", [choice.season]);
    }
  }
  const incompleteScan = !series.length || series.some((source) => source.complete === false);
  if (incompleteScan) globalReasons.add("emby_inventory_incomplete");
  const checkedDate = followCheckDate(now);
  const ordered = [...catalog.values()].sort((left, right) => left.seasonNumber - right.seasonNumber);
  const lastDocumentedSeason =
    ordered.filter(({ episodes, airDate }) => episodes.length > 0 || dateOnly(airDate ?? null)).at(-1)?.seasonNumber ??
    0;
  const results = ordered.map((season) => {
    const result = seasonResult(
      season,
      checkedDate,
      lastDocumentedSeason,
      coverage.get(season.seasonNumber) ?? new Set<number>(),
      outsideCatalogNumbers.get(season.seasonNumber)?.size ?? 0,
      new Set([...globalReasons, ...(seasonReasons.get(season.seasonNumber) ?? [])]),
    );
    const episodeDetails = details.catalogue(season, result, checkedDate);
    return episodeDetails.length ? { ...result, detailCount: episodeDetails.length, episodeDetails } : result;
  });
  const notices: string[] = [];
  if (incompleteScan) notices.push("Emby 分集读取不完整，暂不能确认缺集。");
  if (
    results.some(
      ({ status, reviewReasons }) =>
        status === "pending" &&
        reviewReasons?.some(
          (reason) =>
            reason === "season_mapping_ambiguous" ||
            reason === "episode_number_conflict" ||
            reason === "emby_numbers_outside_catalog",
        ),
    )
  )
    notices.push("部分分季或集号待核验，受影响的缺集暂不确认。");
  if (!catalog.size || [...catalog.values()].some((season) => season.complete === false))
    notices.push("TMDB 分季目录不完整。");
  const unassignedEpisodes = details.unresolved(null);
  return {
    seasons: results,
    mappings,
    warning: notices.join(" ") || null,
    ...(unassignedEpisodes.length ? { unassignedEpisodes } : {}),
  };
}
