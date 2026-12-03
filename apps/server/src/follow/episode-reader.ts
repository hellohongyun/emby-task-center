import type { FollowEpisodePage, FollowEpisodeQuery, FollowWork } from "@emby-task-center/contracts/follow";

const pageSize = 40;

export function pageFollowEpisodes(work: FollowWork, query: FollowEpisodeQuery): FollowEpisodePage {
  const saved =
    query.season === "unassigned"
      ? work.unassignedEpisodes
      : work.seasons.find(({ seasonNumber }) => seasonNumber === query.season)?.episodeDetails;
  const rows = saved ?? [];
  const selected =
    query.filter === "all"
      ? rows
      : query.filter === "missing"
        ? rows.filter((row) => row.kind === "catalog" && row.status === "missing")
        : rows.filter((row) => row.kind === "local" || row.status === "pending");
  return {
    rows: selected.slice(query.offset, query.offset + pageSize),
    total: selected.length,
    offset: query.offset,
    limit: pageSize,
  };
}
