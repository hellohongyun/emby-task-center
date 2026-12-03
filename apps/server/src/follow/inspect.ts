import { analyzeFollowSeasons } from "./season-analysis";
import type { FollowSeasonResult } from "@emby-task-center/contracts/follow";
import type { FollowInspectionResult, FollowOverrides } from "./snapshot";
import { createFollowSources, createFollowTmdbCache, type FollowWorkSource } from "./sources";
import type { VirtualLibraryItem } from "@emby-task-center/contracts/virtual-library";
import { readFollowSeriesPart } from "./series-family";
import { followCheckDate } from "./season-evidence";
import { sourceTitle } from "./source-values";

const issueMessages = {
  unmatched: "未能确认这部作品的 TMDB 条目。",
  conflict: "作品的 TMDB ID 或匹配结果存在冲突，将在下次检查时重新核验。",
  emby_unavailable: "部分 Emby 条目或分集未能完整读取。",
  tmdb_unavailable: "暂未取得完整的 TMDB 资料。",
} satisfies Record<NonNullable<FollowWorkSource["issue"]>, string>;

function titleKeys(work: FollowWorkSource): Set<string> {
  return new Set(
    [work.title, ...(work.aliases ?? []), work.family?.title ?? ""]
      .flatMap((name) => [sourceTitle(name), sourceTitle(readFollowSeriesPart(name)?.base ?? "")])
      .filter(Boolean),
  );
}

export function createFollowInspector(connection: () => Parameters<typeof createFollowSources>[0]) {
  const tmdbCache = createFollowTmdbCache();
  return async ({
    items,
    overrides,
    now,
    signal,
    forceCatalog,
  }: {
    items: VirtualLibraryItem[];
    overrides: FollowOverrides;
    now: Date;
    signal: AbortSignal;
    forceCatalog: boolean;
  }): Promise<FollowInspectionResult> => {
    if (forceCatalog) tmdbCache.clear();
    const sources = await createFollowSources({ ...connection(), tmdbCache }).load(items, {
      signal,
      identityOverrides: overrides.identity,
      checkedDate: followCheckDate(now),
    });
    const unresolved = sources
      .filter((work) => !work.tmdbId && work.mediaType === "tv")
      .map((work) => ({ detectedId: work.detectedTmdbId, titles: titleKeys(work) }));

    const works: FollowInspectionResult["works"] = sources.map((work) => {
      const { itemIds, mediaType, tmdbId, detectedTmdbId, issue } = work;
      const titles = titleKeys(work);
      const unclearInventory =
        mediaType === "tv" &&
        tmdbId != null &&
        unresolved.some(
          ({ detectedId, titles: unresolvedTitles }) =>
            detectedId === tmdbId || [...unresolvedTitles].some((title) => titles.has(title)),
        );
      const matchingOverrides = Object.fromEntries(
        Object.entries(overrides.seasons)
          .filter(([, value]) => value.tmdbId === tmdbId)
          .map(([key, value]) => [key, value.seasonNumber]),
      );
      const analysis =
        mediaType === "tv" && tmdbId
          ? analyzeFollowSeasons({
              seasons: work.seasons,
              series: work.series,
              overrides: matchingOverrides,
              standalonePart: work.standalonePart,
              now,
            })
          : { seasons: [], mappings: [], warning: null, unassignedEpisodes: undefined };
      const followSeasons = unclearInventory
        ? analysis.seasons.map<FollowSeasonResult>((season) =>
            season.status === "missing"
              ? {
                  ...season,
                  status: "pending",
                  missing: [],
                  episodeDetails: season.episodeDetails?.map((episode) =>
                    episode.kind === "catalog" && episode.status === "missing"
                      ? { ...episode, status: "pending" }
                      : episode,
                  ),
                  reviewReasons: [...(season.reviewReasons ?? []), "related_work_unmatched"],
                }
              : season,
          )
        : analysis.seasons;
      return {
        key: tmdbId ? `${mediaType}:${tmdbId}` : `emby:${itemIds[0]}`,
        type: mediaType,
        title: work.title,
        ...(work.aliases?.length ? { aliases: work.aliases } : {}),
        ...(work.family ? { family: work.family } : {}),
        year: work.year,
        overview: work.overview || null,
        tmdbId,
        ...(detectedTmdbId != null ? { detectedTmdbId } : {}),
        tmdbStatus: work.status,
        match: issue === "conflict" ? "conflict" : tmdbId ? "matched" : "pending",
        itemIds,
        seasons: followSeasons,
        ...(analysis.unassignedEpisodes?.length ? { unassignedEpisodes: analysis.unassignedEpisodes } : {}),
        mappings: analysis.mappings,
        warning:
          (issue ? issueMessages[issue] : null) ??
          analysis.warning ??
          (unclearInventory ? "同库有疑似同一作品的待匹配条目，暂缓判定缺集。" : null),
      };
    });
    const unavailable = sources.every(
      ({ issue, tmdbId }) => !tmdbId && (issue === "emby_unavailable" || issue === "tmdb_unavailable"),
    );
    const retryItemIds = [
      ...new Set(
        sources.flatMap(({ issue, itemIds }) =>
          issue === "emby_unavailable" || issue === "tmdb_unavailable" ? itemIds : [],
        ),
      ),
    ];
    return {
      works,
      unavailable,
      failureReason:
        unavailable && sources.some((work) => work.issue === "tmdb_unavailable" || work.detectedTmdbId != null)
          ? "暂时无法读取 TMDB 资料。分季与缺集将在资料恢复后重新核验。"
          : undefined,
      ...(retryItemIds.length ? { retryItemIds, retrySoon: true } : {}),
    };
  };
}
