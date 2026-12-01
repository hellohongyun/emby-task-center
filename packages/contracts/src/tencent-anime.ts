import { z } from "zod";

export const tencentCategories = ["anime", "tv", "movie", "variety", "documentary"] as const;
export type TencentCategory = (typeof tencentCategories)[number];
export const tencentCategoryLabels: Record<TencentCategory, string> = {
  anime: "动漫",
  tv: "电视剧",
  movie: "电影",
  variety: "综艺",
  documentary: "纪录片",
};

export const tencentBoards = ["hot", "search", "rising", "upcoming"] as const;
export type TencentBoard = (typeof tencentBoards)[number];
export const tencentBoardLabels: Record<TencentBoard, string> = {
  hot: "热播榜",
  search: "热搜榜",
  rising: "飙升榜",
  upcoming: "期待榜",
};

export interface TencentEpisode {
  /** A source period label, kept verbatim rather than rendering a date as an episode ordinal. */
  label?: string;
  period?: { date?: string; issue?: number };
  /** Validated source parts. Anime requires both halves; variety may expose the sole released upper part. */
  parts?: Array<{
    id: string;
    label: "上" | "下";
    title: string;
    subtitle?: string;
    durationSeconds?: number;
    access: "free" | "vip" | "paid" | "unknown";
    availableAt: string | null;
  }>;
  /** Source duration in seconds; never inferred from the episode count. */
  durationSeconds?: number;
  /** Source episode subtitle, separate from its display/play title. */
  subtitle?: string;
  id: string;
  number: number;
  title: string;
  access: "free" | "vip" | "paid" | "unknown";
  /** Actual availability time, when the source provides it. Never a predicted schedule. */
  availableAt: string | null;
}

export interface TencentWorkSummary {
  /** Legacy records without a category are anime. */
  category?: TencentCategory;
  id: string;
  title: string;
  year: number | null;
  posterUrl: string | null;
}

export interface TencentWorkDetails extends TencentWorkSummary {
  /** Explicit annual source partition; this scope never changes the work's original release year. */
  directoryScope?: { year: number; label: string };
  /** Explicitly classified supplementary videos, excluded from full-episode completeness. */
  excludedExtras?: Array<{ id: string; title: string; reason: string }>;
  /** Validated source broadcast date for this cover, not an episode availability time. */
  premiereDate?: string | null;
  /** Explicit source cover navigation, without any inferred season ordering. */
  relatedWorks?: Array<{ id: string; title: string }>;
  feature?: Omit<TencentEpisode, "number">;
  /** Explicit language editions of the same feature; never different cuts or inferred duplicate movies. */
  featureVersions?: Array<Omit<TencentEpisode, "number"> & { language: string }>;
  directoryWarning?: string | null;
  overview: string;
  tmdbId: number | null;
  releaseState: "released" | "upcoming" | "unknown";
  episodes: TencentEpisode[];
  /** True only after the complete released full-episode directory was validated. */
  episodesComplete: boolean;
  totalEpisodes: number | null;
  updateText: string | null;
}

export interface TencentBoardEntry extends TencentWorkSummary {
  rank: number;
}

export interface TencentBoardStatus {
  category?: TencentCategory;
  /** The validated official category configuration does not offer this board. */
  unsupported?: boolean;
  sourceRevision?: string;
  board: TencentBoard;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  error: string | null;
  count: number;
}

export interface TencentRank {
  category?: TencentCategory;
  board: TencentBoard;
  rank: number;
  previousRank: number | null;
  current: boolean;
  seenAt: string;
}

export interface TencentMatchCandidate {
  recommendedSeason?: number;
  recommendedOffset?: number;
  evidence?: string[];
  mediaType?: "tv" | "movie";
  rootId?: number;
  libraryItemId: number;
  embyItemId: string | null;
  title: string;
  year: number | null;
  tmdbId: number | null;
  rootName: string;
  seasons: number[];
}

export interface TencentAnimeMatch {
  /** Period-by-period evidence; an unlinked date is never treated as a made-up local ordinal. */
  episodeCoverage?: Array<{
    sourceId: string;
    state: "present" | "absent" | "unknown";
    missingParts?: Array<"上" | "下">;
    reason?: string;
  }>;
  episodeLinks?: Array<{ sourceId: string; libraryItemId: number; season: number; number: number }>;
  seasonMissing?: boolean;
  /** Equivalent verified inventories; episode presence is a union, never a sum of versions. */
  sources?: Array<{
    libraryItemId: number;
    rootId?: number;
    embyItemId: string | null;
    title: string;
    rootName: string;
  }>;
  evidence?: string[];
  confidence?: "high" | "medium" | "low";
  method?: string;
  targetType?: "series" | "movie";
  segments?: TencentMappingSegment[];
  mode: "auto" | "manual" | "ignored";
  state: "matched" | "ambiguous" | "unmatched" | "unavailable";
  libraryItemId: number | null;
  embyItemId: string | null;
  title: string | null;
  season: number | null;
  /** Local episode number = Tencent episode number + offset. */
  episodeOffset: number;
  candidates: TencentMatchCandidate[];
  reason: string | null;
}

export const tencentAvailabilityStatuses = [
  "available",
  "missing_title",
  "missing_episodes",
  "missing_season",
  "waiting",
  "upcoming",
  "needs_review",
  "unknown",
  "ignored",
] as const;
export type TencentAvailabilityStatus = (typeof tencentAvailabilityStatuses)[number];

export interface TencentAnimeAvailability {
  /** Individual unresolved editions/parts do not conceal other verified missing episodes. */
  pendingEpisodes?: TencentEpisode[];
  status: TencentAvailabilityStatus;
  missingEpisodes: TencentEpisode[];
  waitingEpisodes: TencentEpisode[];
  localEpisodeNumbers: number[];
  reason: string | null;
}

export interface TencentAnimeItem extends TencentWorkDetails {
  ranks: TencentRank[];
  firstSeenAt: string;
  lastSeenAt: string;
  detailFetchedAt: string | null;
  detailError: string | null;
  match: TencentAnimeMatch;
  availability: TencentAnimeAvailability;
}

export const tencentAnimeSettingsSchema = z.object({
  enabled: z.boolean(),
  boardIntervalMinutes: z.number().int().min(15).max(1440),
  detailIntervalMinutes: z.number().int().min(5).max(1440),
  graceMinutes: z.number().int().min(0).max(1440),
});
export type TencentAnimeSettings = z.infer<typeof tencentAnimeSettingsSchema>;
export const defaultTencentAnimeSettings: TencentAnimeSettings = {
  enabled: true,
  boardIntervalMinutes: 30,
  detailIntervalMinutes: 15,
  graceMinutes: 30,
};

export const tencentMappingSegmentSchema = z.object({
  libraryItemId: z.number().int().positive(),
  season: z.number().int().min(1).max(999),
  sourceStart: z.number().int().min(1).max(100000),
  sourceEnd: z.number().int().min(1).max(100000).nullable(),
  episodeOffset: z.number().int().min(-10000).max(10000).default(0),
});
export type TencentMappingSegmentInput = z.infer<typeof tencentMappingSegmentSchema>;
export interface TencentMappingSegment extends TencentMappingSegmentInput {
  embyItemId?: string | null;
  title?: string | null;
  rootName?: string;
  available?: boolean;
}

export const tencentAnimeMatchSchema = z
  .object({
    mode: z.enum(["auto", "manual", "ignored"]),
    targetType: z.enum(["series", "movie"]).optional(),
    libraryItemId: z.number().int().positive().optional(),
    season: z.number().int().min(1).max(999).optional(),
    episodeOffset: z.number().int().min(-10000).max(10000).default(0),
    segments: z.array(tencentMappingSegmentSchema).min(1).max(30).optional(),
  })
  .superRefine((value, context) => {
    if (
      value.targetType === "movie" &&
      (value.mode !== "manual" ||
        !value.libraryItemId ||
        value.season != null ||
        value.segments ||
        value.episodeOffset !== 0)
    )
      context.addIssue({ code: "custom", message: "电影关联仅接受手动选择作品，不使用分季、区间或偏移" });
    if (
      value.mode === "manual" &&
      value.targetType !== "movie" &&
      !value.segments &&
      (!value.libraryItemId || !value.season)
    )
      context.addIssue({ code: "custom", message: "手动关联需要选择 Emby 作品和分季" });
    if (value.mode !== "manual" && value.episodeOffset !== 0)
      context.addIssue({ code: "custom", message: "集数偏移仅适用于手动关联" });
    if (value.mode !== "manual" && value.segments)
      context.addIssue({ code: "custom", message: "区间映射仅适用于手动关联" });
    for (const [index, segment] of (value.segments ?? []).entries()) {
      const previous = value.segments?.[index - 1];
      if (
        (segment.sourceEnd != null && segment.sourceEnd < segment.sourceStart) ||
        segment.sourceStart + segment.episodeOffset < 1 ||
        (previous && (previous.sourceEnd == null || previous.sourceEnd >= segment.sourceStart))
      )
        context.addIssue({
          code: "custom",
          path: ["segments", index],
          message: "区间必须有序且不重叠，映射后的本地集号必须为正数",
        });
    }
  });
export type TencentAnimeMatchInput = z.infer<typeof tencentAnimeMatchSchema>;

export interface TencentAnimeCatalog {
  category?: TencentCategory;
  inventory?: { enabled: boolean; lastScannedAt: string | null; stale: boolean };
  sync?: TencentAnimeSyncStatus;
  items: TencentAnimeItem[];
  total: number;
  page: number;
  pageSize: number;
  boards: TencentBoardStatus[];
  settings: TencentAnimeSettings;
  syncing: boolean;
}

export interface TencentAnimeSyncStatus {
  phase: "idle" | "boards" | "details";
  startedAt: string | null;
  finishedAt: string | null;
  processed: number;
  total: number;
  failed: number;
  currentTitle: string | null;
  interrupted: boolean;
}
