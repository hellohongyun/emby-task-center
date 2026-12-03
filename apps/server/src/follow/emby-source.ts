import type { VirtualLibraryItem } from "@emby-task-center/contracts/virtual-library";
import { isUnnumberedEmbySpecial, validateEmbyEpisodeRange } from "../integrations/emby-episode-range";
import { fetchAllEmbyItems, type EmbyRawItem } from "../integrations/emby-pagination";
import { discardBody } from "../util/http";
import type { EmbyFollowEpisode, EmbyFollowSeries } from "./source-types";
import { sourceDate, sourceInteger, sourcePathIds, sourceProviderTmdbIds, sourceText } from "./source-values";
import { verifyRelatedEpisodes } from "./episode-ownership";

export interface EmbyFollowItem {
  providerIds: number[];
  pathIds: number[];
  episodePathIds: number[];
  episodePathsAgree: boolean;
  name: string;
  originalTitle: string;
  overview: string;
  year: number | null;
  premiereDate: string | null;
  series: EmbyFollowSeries | null;
}

function isVirtual(item: EmbyRawItem): boolean {
  return (
    item.IsPlaceHolder === true ||
    item.IsMissing === true ||
    item.IsVirtualItem === true ||
    sourceText(item.LocationType).toLowerCase() === "virtual"
  );
}

function readEpisode(item: EmbyRawItem, workIds: ReadonlySet<number>): EmbyFollowEpisode {
  if (item.Type !== "Episode") throw new Error("emby_follow_wrong_type");
  const seasonNumber = sourceInteger(item.ParentIndexNumber, 0);
  if (item.ParentIndexNumber != null && seasonNumber === null) throw new Error("emby_follow_invalid_season");
  const special = isUnnumberedEmbySpecial({
    seasonNumber,
    episodeNumber: item.IndexNumber,
    episodeNumberEnd: item.IndexNumberEnd,
  });
  const range = special ? null : validateEmbyEpisodeRange(item.IndexNumber, item.IndexNumberEnd);
  const providerIds = [...new Set(sourceProviderTmdbIds(item.ProviderIds))].filter((id) => !workIds.has(id));
  return {
    seasonNumber,
    number: range?.start ?? null,
    endNumber: item.IndexNumberEnd == null ? null : (range?.end ?? null),
    name: sourceText(item.Name),
    overview: sourceText(item.Overview),
    tmdbEpisodeId: providerIds.length === 1 ? providerIds[0] : undefined,
    airDate: sourceDate(item.PremiereDate),
    path: sourceText(item.Path) || sourceText(item.FileName) || null,
  };
}

export function createFollowEmbySource(options: {
  embyBaseUrl?: string;
  embyApiKey?: string;
  fetchImpl: typeof fetch;
  signal?: AbortSignal;
}) {
  async function getItems(query: URLSearchParams): Promise<unknown> {
    options.signal?.throwIfAborted();
    if (!options.embyBaseUrl || !options.embyApiKey) throw new Error("emby_follow_not_configured");
    const url = new URL(options.embyBaseUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw new Error("emby_follow_invalid_base");
    const basePath = url.pathname.replace(/\/+$/, "");
    url.pathname = /\/emby$/i.test(basePath) ? `${basePath}/Items` : `${basePath}/emby/Items`;
    url.search = query.toString();
    url.hash = "";
    const deadline = AbortSignal.timeout(15_000);
    let response: Response | undefined;
    try {
      response = await options.fetchImpl(url, {
        headers: { "X-Emby-Token": options.embyApiKey, accept: "application/json" },
        signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline,
        redirect: "error",
      });
      if (!response.ok) throw new Error("emby_follow_request_failed");
      return await response.json();
    } catch (error) {
      discardBody(response);
      throw error;
    }
  }

  return async function read(item: VirtualLibraryItem, type: "Movie" | "Series"): Promise<EmbyFollowItem> {
    if (!item.itemId.trim() || item.itemId.includes(",")) throw new Error("emby_follow_invalid_item_id");
    const items = await fetchAllEmbyItems(
      getItems,
      new URLSearchParams({
        Ids: item.itemId,
        Fields: "Path,ProviderIds,OriginalTitle,ProductionYear,PremiereDate,Overview",
      }),
      1,
    );
    const entry = items[0];
    if (items.length !== 1 || !entry || entry.Id !== item.itemId || entry.Type !== type || isVirtual(entry))
      throw new Error("emby_follow_wrong_work");
    const name = sourceText(entry.Name);
    if (!name) throw new Error("emby_follow_invalid_work");
    const path = sourceText(entry.Path) || sourceText(entry.FileName) || null;
    const providerIds = sourceProviderTmdbIds(entry.ProviderIds);
    const information: EmbyFollowItem = {
      providerIds,
      pathIds: sourcePathIds(path),
      episodePathIds: [],
      episodePathsAgree: false,
      name,
      originalTitle: sourceText(entry.OriginalTitle),
      overview: sourceText(entry.Overview),
      year: sourceInteger(entry.ProductionYear) ?? item.year,
      premiereDate: sourceDate(entry.PremiereDate),
      series: null,
    };
    if (type === "Movie") return information;

    const series: EmbyFollowSeries = { itemId: item.itemId, name, path, episodes: [] };
    information.series = series;
    try {
      const episodes = await fetchAllEmbyItems(
        getItems,
        new URLSearchParams({
          ParentId: item.itemId,
          Recursive: "true",
          IncludeItemTypes: "Episode",
          IsMissing: "false",
          IsPlaceHolder: "false",
          Fields: "Path,IndexNumber,IndexNumberEnd,ParentIndexNumber,PremiereDate,Overview,ProviderIds",
        }),
        250,
      );
      const available = episodes.filter((episode) => !isVirtual(episode));
      const workIds = new Set([...information.providerIds, ...information.pathIds]);
      const verified = await verifyRelatedEpisodes(getItems, available, item.itemId, [...workIds], options.signal);
      for (const episode of available) {
        if (episode.SeriesId != null && episode.SeriesId !== item.itemId && !verified.has(episode.Id)) {
          series.complete = false;
          continue;
        }
        try {
          series.episodes.push(readEpisode(episode, workIds));
        } catch {
          series.complete = false;
        }
      }
      const regular = series.episodes.filter((episode) => episode.seasonNumber !== 0);
      const pathIds = regular.map((episode) => sourcePathIds(episode.path));
      information.episodePathIds = [...new Set(pathIds.flat())];
      information.episodePathsAgree =
        series.complete !== false &&
        pathIds.length > 0 &&
        information.episodePathIds.length === 1 &&
        pathIds.every((ids) => ids.length === 1);
    } catch {
      options.signal?.throwIfAborted();
      series.complete = false;
    }
    return information;
  };
}
