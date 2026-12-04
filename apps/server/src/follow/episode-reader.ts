import type {
  FollowEpisodeDetail,
  FollowEpisodePage,
  FollowEpisodeQuery,
  FollowWork,
} from "@emby-task-center/contracts/follow";

const pageSize = 40;

function readEpisodeStatus(row: FollowEpisodeDetail): FollowEpisodeDetail {
  // Older snapshots stored undated, unowned catalogue rows as pending.
  return row.kind === "catalog" && row.status === "pending" && row.airDate === null && !row.files.length
    ? { ...row, status: "unknown_air_date" }
    : row;
}

export function pageFollowEpisodes(work: FollowWork, query: FollowEpisodeQuery): FollowEpisodePage {
  const saved =
    query.season === "unassigned"
      ? work.unassignedEpisodes
      : work.seasons.find(({ seasonNumber }) => seasonNumber === query.season)?.episodeDetails;
  const rows = (saved ?? []).map(readEpisodeStatus);
  const selected =
    query.filter === "all"
      ? rows
      : query.filter === "unresolved"
        ? rows.filter((row) => row.kind === "local" || row.status === "pending")
        : rows.filter((row) => row.kind === "catalog" && row.status === query.filter);
  return {
    rows: selected.slice(query.offset, query.offset + pageSize),
    total: selected.length,
    offset: query.offset,
    limit: pageSize,
  };
}
