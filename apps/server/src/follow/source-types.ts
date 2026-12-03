import type { FollowFamily, FollowSeasonScheduleSource } from "@emby-task-center/contracts/follow";

export interface EmbyFollowEpisode {
  seasonNumber: number | null;
  number: number | null;
  endNumber: number | null;
  name: string;
  overview?: string;
  tmdbEpisodeId?: number;
  airDate: string | null;
  path: string | null;
}

export interface EmbyFollowSeries {
  itemId: string;
  name: string;
  path: string | null;
  episodes: EmbyFollowEpisode[];
  complete?: boolean;
  standalonePart?: number;
  alternateSeasons?: ReadonlyMap<number, number>;
}

export interface FollowSeason {
  seasonNumber: number;
  name: string | null;
  airDate?: string | null;
  episodes: Array<{
    number: number;
    name: string;
    airDate: string | null;
    supplementalAirDate?: string;
    overview?: string;
    tmdbEpisodeId?: number;
  }>;
  complete?: boolean;
  scheduleSource?: FollowSeasonScheduleSource;
}

export type FollowSourceIssue = "unmatched" | "conflict" | "emby_unavailable" | "tmdb_unavailable";

export interface FollowWorkSource {
  mediaType: "movie" | "tv";
  itemIds: string[];
  title: string;
  aliases?: string[];
  family?: FollowFamily;
  standalonePart?: number;
  year: number | null;
  tmdbId: number | null;
  detectedTmdbId?: number;
  overview: string;
  status: string | null;
  series: EmbyFollowSeries[];
  seasons: FollowSeason[];
  issue: FollowSourceIssue | null;
}
