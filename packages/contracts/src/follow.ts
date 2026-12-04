import { z } from "zod";

export const FollowToggleSchema = z.strictObject({ enabled: z.boolean() });
export const FollowMappingSchema = z.strictObject({
  itemId: z.string().trim().min(1).max(256),
  localSeason: z.number().int().min(0).max(999),
  tmdbSeason: z.number().int().min(1).max(999).nullable(),
});
export const FollowMatchSchema = z.strictObject({
  itemId: z.string().trim().min(1).max(256),
  tmdbId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable(),
});
export const FollowEpisodeQuerySchema = z.strictObject({
  work: z.string().trim().min(1).max(256),
  season: z.union([
    z.literal("unassigned"),
    z
      .string()
      .regex(/^[1-9]\d{0,2}$/)
      .transform(Number),
  ]),
  filter: z.enum(["all", "missing", "unresolved", "unknown_air_date"]).default("all"),
  offset: z
    .string()
    .regex(/^\d{1,6}$/)
    .default("0")
    .transform(Number)
    .pipe(z.number().max(100_000)),
});
export type FollowMappingInput = z.infer<typeof FollowMappingSchema>;
export type FollowMatchInput = z.infer<typeof FollowMatchSchema>;
export type FollowEpisodeQuery = z.infer<typeof FollowEpisodeQuerySchema>;

export interface FollowEpisodeFile {
  name: string | null;
  localSeason: number | null;
  number: number | null;
  endNumber: number | null;
}

export type FollowEpisodeDetail =
  | {
      kind: "catalog";
      number: number;
      title: string | null;
      airDate: string | null;
      status: "owned" | "missing" | "scheduled" | "unknown_air_date" | "pending";
      files: Array<FollowEpisodeFile & { match: "number" | "metadata" | "alternate_order" | "manual" }>;
    }
  | { kind: "local"; file: FollowEpisodeFile; reason: "outside_catalog" | "number_conflict" | "season_unmapped" };

export interface FollowEpisodePage {
  rows: FollowEpisodeDetail[];
  total: number;
  offset: number;
  limit: number;
  checkedAt?: string | null;
}

export type FollowSeasonReviewReason =
  | "tmdb_catalog_unavailable"
  | "tmdb_no_schedule"
  | "tmdb_missing_air_dates"
  | "emby_inventory_incomplete"
  | "emby_numbers_outside_catalog"
  | "season_mapping_ambiguous"
  | "episode_number_conflict"
  | "related_work_unmatched";

export interface FollowSeasonScheduleSource {
  tmdbId: number;
  seasonNumber: number;
}

export interface FollowSeasonResult {
  seasonNumber: number;
  name: string;
  status: "complete" | "catalog_complete" | "missing" | "pending" | "upcoming" | "unscheduled";
  aired: number;
  owned: number;
  catalogEpisodes?: number;
  catalogOwned?: number;
  outsideCatalogCount?: number;
  missing: number[];
  nextEpisode: { number: number; airDate: string } | null;
  premiereDate?: string;
  scheduleSource?: FollowSeasonScheduleSource;
  reviewReasons?: FollowSeasonReviewReason[];
  detailCount?: number;
  episodeDetails?: FollowEpisodeDetail[];
}

export interface FollowLocalSeason {
  itemId: string;
  itemName: string;
  localSeason: number;
  tmdbSeason: number | null;
  manual: boolean;
}

export interface FollowFamily {
  key: string;
  title: string;
  order: number;
}

export interface FollowWork {
  key: string;
  type: "movie" | "tv";
  title: string;
  aliases?: string[];
  family?: FollowFamily;
  year: number | null;
  overview: string | null;
  tmdbId: number | null;
  detectedTmdbId?: number;
  tmdbStatus: string | null;
  match: "matched" | "pending" | "conflict";
  itemIds: string[];
  seasons: FollowSeasonResult[];
  mappings: FollowLocalSeason[];
  warning: string | null;
  stale?: boolean;
  unassignedCount?: number;
  unassignedEpisodes?: FollowEpisodeDetail[];
}

export type FollowChange =
  | {
      kind: "episodes_added" | "missing_resolved" | "missing_detected";
      workKey: string;
      title: string;
      seasonNumber: number;
      seasonName: string;
      episodeCount: number;
      episodes: number[];
    }
  | {
      kind: "schedule_announced" | "schedule_changed";
      workKey: string;
      title: string;
      seasonNumber: number;
      seasonName: string;
      episodeNumber: number | null;
      airDate: string;
    };

export interface FollowChangeSet {
  checkedAt: string;
  items: FollowChange[];
}

export interface FollowLibrary {
  id: string;
  name: string;
  posterImageTag?: string | null;
  state: "queued" | "checking" | "ready" | "error";
  checkedAt: string | null;
  error: string | null;
  works: FollowWork[];
  latestChanges?: FollowChangeSet;
}
