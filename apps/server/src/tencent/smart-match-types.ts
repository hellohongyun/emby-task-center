import type { TencentMappingSegmentInput } from "@emby-task-center/contracts/tencent-anime";

export type SmartContentKind = "animation" | "live_action" | "motion_comic" | "variety" | "documentary" | "unknown";
export interface SmartEpisodeEvidence {
  number: number;
  title?: string | null;
  subtitle?: string | null;
  /** Original air date when known. Paid availability is intentionally not an air date. */
  airDate?: string | null;
  durationSeconds?: number | null;
}
export interface SmartSeasonEvidence {
  season: number;
  title?: string | null;
  aliases?: string[];
  premiereYear?: number | null;
  premiereDate?: string | null;
  /** Authoritative season length, never the largest scanned episode number. */
  episodeCount?: number | null;
  episodes?: SmartEpisodeEvidence[];
}
export interface SmartMatchWork {
  verifiedRelatedSeasons?: Array<{
    season: number;
    embyItemId?: string;
    tmdbId?: number;
    premiereDate?: string | null;
  }>;
  title: string;
  year: number | null;
  tmdbId: number | null;
  aliases?: string[];
  premiereDate?: string | null;
  relatedTitles?: string[];
  contentKind?: SmartContentKind;
  episodes: SmartEpisodeEvidence[];
}
export interface SmartMatchCandidate {
  libraryItemId: number;
  rootId?: number;
  embyItemId: string | null;
  title: string;
  aliases: string[];
  year: number | null;
  tmdbId: number | null;
  seasons: number[];
  seasonDetails?: SmartSeasonEvidence[];
  contentKind?: SmartContentKind;
}
export interface SmartMatchRecommendation {
  libraryItemId: number;
  season?: number;
  episodeOffset?: number;
  evidence: string[];
  reason: string;
}
export interface SmartMatchResult {
  seasonMissing?: boolean;
  state: "matched" | "ambiguous" | "unmatched";
  libraryItemId?: number;
  season?: number;
  episodeOffset?: number;
  segments?: TencentMappingSegmentInput[];
  evidence: string[];
  confidence: "high" | "medium" | "low";
  method: string;
  reason: string;
  candidates: SmartMatchRecommendation[];
}
