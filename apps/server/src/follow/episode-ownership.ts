import { fetchAllEmbyItems, type EmbyItemsGet, type EmbyRawItem } from "../integrations/emby-pagination";
import { sourceInteger, sourcePathIds, sourceProviderTmdbIds, sourceText } from "./source-values";

const maxRelatedSeries = 8;

function relatedOwner(episode: EmbyRawItem, itemId: string, tmdbId: number): string | undefined {
  const seriesId = episode.SeriesId;
  if (
    typeof seriesId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,256}$/.test(seriesId) ||
    seriesId === itemId ||
    episode.Type !== "Episode" ||
    !sourceInteger(episode.ParentIndexNumber) ||
    !sourceInteger(episode.IndexNumber) ||
    episode.ExtraType
  )
    return undefined;
  const ids = sourcePathIds(sourceText(episode.Path) || sourceText(episode.FileName));
  return ids.length === 1 && ids[0] === tmdbId ? seriesId : undefined;
}

/** Verify only episodes in the selected ParentId response. Never enumerate any related series. */
export async function verifyRelatedEpisodes(
  getItems: EmbyItemsGet,
  entries: EmbyRawItem[],
  itemId: string,
  selectedTmdbIds: number[],
  signal?: AbortSignal,
): Promise<Set<string>> {
  const ids = [...new Set(selectedTmdbIds)];
  if (ids.length !== 1) return new Set();
  const tmdbId = ids[0]!;
  const candidates = entries.flatMap((episode) => {
    const owner = relatedOwner(episode, itemId, tmdbId);
    return owner ? [{ owner, episode: episode.Id }] : [];
  });
  const owners = [...new Set(candidates.map(({ owner }) => owner))];
  if (!owners.length || owners.length > maxRelatedSeries) return new Set();
  try {
    const parents = await fetchAllEmbyItems(
      getItems,
      new URLSearchParams({ Ids: owners.join(","), Fields: "ProviderIds,Path" }),
      maxRelatedSeries,
    );
    const acceptedOwners = new Set(
      parents
        .filter((parent) => {
          if (parent.Type !== "Series" || !owners.includes(parent.Id)) return false;
          const provider = sourceProviderTmdbIds(parent.ProviderIds);
          const paths = sourcePathIds(sourceText(parent.Path));
          return provider.includes(tmdbId) && [...provider, ...paths].every((id) => id === tmdbId);
        })
        .map(({ Id }) => Id),
    );
    return new Set(candidates.filter(({ owner }) => acceptedOwners.has(owner)).map(({ episode }) => episode));
  } catch {
    signal?.throwIfAborted();
    return new Set();
  }
}
