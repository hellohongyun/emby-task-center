import { mapSources, sourceInteger, sourceRecord } from "./source-values";

interface FollowAlternateEpisode {
  seasonNumber: number;
  number: number;
  tmdbEpisodeId: number;
}

export interface FollowAlternateOrder {
  groups: { order: number; episodes: FollowAlternateEpisode[] }[];
}

interface GroupSummary {
  id: string;
  priority: number;
  groupCount: number;
  episodeCount: number;
}

const typeOrder = [1, 7, 2, 4, 6, 5];
const maximumOrders = 6;

function summaries(value: unknown, workId: number): GroupSummary[] {
  const list = sourceRecord(value);
  if (list?.id !== workId || !Array.isArray(list.results)) return [];
  const candidates: GroupSummary[] = [];
  for (const result of list.results) {
    const item = sourceRecord(result);
    const id = item?.id;
    const priority = typeOrder.indexOf(sourceInteger(item?.type) ?? 0);
    const groupCount = sourceInteger(item?.group_count, 2);
    const episodeCount = sourceInteger(item?.episode_count);
    if (
      typeof id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(id) ||
      priority < 0 ||
      groupCount == null ||
      episodeCount == null ||
      groupCount > episodeCount
    )
      continue;
    candidates.push({ id, priority, groupCount, episodeCount });
  }
  candidates.sort((left, right) => left.priority - right.priority || right.episodeCount - left.episodeCount);
  const ids = new Set<string>();
  return candidates
    .filter(({ id }) => {
      if (ids.has(id)) return false;
      ids.add(id);
      return true;
    })
    .slice(0, maximumOrders);
}

function alternateOrder(value: unknown, summary: GroupSummary, workId: number): FollowAlternateOrder | null {
  const detail = sourceRecord(value);
  if (detail?.id !== summary.id || !Array.isArray(detail.groups) || detail.groups.length !== summary.groupCount)
    return null;
  const groups: FollowAlternateOrder["groups"] = [];
  const orders = new Set<number>();
  const episodeIds = new Set<number>();
  const canonicalEpisodes = new Set<string>();
  for (const rawGroup of detail.groups) {
    const group = sourceRecord(rawGroup);
    const order = sourceInteger(group?.order, 0);
    if (order == null || orders.has(order) || !Array.isArray(group?.episodes) || !group.episodes.length) return null;
    orders.add(order);
    const entries = new Map<number, FollowAlternateEpisode>();
    for (const rawEpisode of group.episodes) {
      const episode = sourceRecord(rawEpisode);
      const position = sourceInteger(episode?.order, 0);
      const seasonNumber = sourceInteger(episode?.season_number, 0);
      const number = sourceInteger(episode?.episode_number);
      const tmdbEpisodeId = sourceInteger(episode?.id);
      if (
        episode?.show_id !== workId ||
        position == null ||
        seasonNumber == null ||
        number == null ||
        tmdbEpisodeId == null ||
        entries.has(position) ||
        episodeIds.has(tmdbEpisodeId)
      )
        return null;
      const key = `${seasonNumber}:${number}`;
      if (canonicalEpisodes.has(key)) return null;
      canonicalEpisodes.add(key);
      episodeIds.add(tmdbEpisodeId);
      entries.set(position, { seasonNumber, number, tmdbEpisodeId });
    }
    const positions = [...entries.keys()].sort((left, right) => left - right);
    const start = positions[0]!;
    if (start > 1 || positions.some((position, index) => position !== start + index)) return null;
    groups.push({ order, episodes: positions.map((position) => entries.get(position)!) });
  }
  if (episodeIds.size !== summary.episodeCount) return null;
  return { groups: groups.sort((left, right) => left.order - right.order) };
}

export async function readTmdbEpisodeGroups(
  workId: number,
  get: (path: string) => Promise<unknown>,
  signal?: AbortSignal,
): Promise<FollowAlternateOrder[]> {
  signal?.throwIfAborted();
  if (sourceInteger(workId) == null) return [];
  try {
    const index = await get(`/tv/${workId}/episode_groups`);
    signal?.throwIfAborted();
    const orders = await mapSources(summaries(index, workId), 2, async (summary) => {
      signal?.throwIfAborted();
      try {
        const detail = await get(`/tv/episode_group/${summary.id}`);
        signal?.throwIfAborted();
        return alternateOrder(detail, summary, workId);
      } catch {
        signal?.throwIfAborted();
        return null;
      }
    });
    return orders.filter((order): order is FollowAlternateOrder => order !== null);
  } catch {
    signal?.throwIfAborted();
    return [];
  }
}
