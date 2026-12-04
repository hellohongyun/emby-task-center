import type { FollowEpisodeDetail, FollowEpisodeFile, FollowSeasonResult } from "@emby-task-center/contracts/follow";
import { dateOnly } from "./season-evidence";
import type { ProjectionIssue } from "./season-mapping";
import type { EmbyFollowEpisode, FollowSeason } from "./source-types";

type CatalogueRow = Extract<FollowEpisodeDetail, { kind: "catalog" }>;
type UnresolvedRow = Extract<FollowEpisodeDetail, { kind: "local" }>;
type MatchedFile = CatalogueRow["files"][number];

const maxFilesPerEpisode = 5;

function fileName(path: string | null): string | null {
  if (!path) return null;
  let decoded = path.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // A local filename may include a literal percent sign.
  }
  // Accept Windows drive paths, but never include metadata from stream URLs or their credentials.
  const address = decoded.normalize("NFKC");
  if (/[a-z][a-z\d+.-]*:\/\//i.test(address) || /^(?![a-z]:[\\/])[a-z][a-z\d+.-]*:/i.test(address)) return null;
  const suffix = decoded.search(/[?#]/);
  if (suffix !== -1) {
    if (/[\\/]/.test(decoded.slice(suffix + 1))) return null;
    decoded = decoded.slice(0, suffix);
  }
  const base = decoded.split(/[\\/]/).at(-1)?.trim();
  if (!base || base === "." || base === ".." || /%(?:2f|5c|3a|3f|23|25)|[:\p{Cc}]/iu.test(base)) return null;
  return base.slice(0, 255);
}

export const followEpisodeAirDate = (episode: FollowSeason["episodes"][number]): string | null =>
  dateOnly(episode.airDate) ?? dateOnly(episode.supplementalAirDate ?? null);

export function collectFollowEpisodeDetails() {
  const files = new WeakMap<EmbyFollowEpisode, FollowEpisodeFile>();
  const bySeason = new Map<number, Map<number, MatchedFile[]>>();
  const unresolvedBySeason = new Map<number | null, Map<string, UnresolvedRow>>();

  function fileRecord(episode: EmbyFollowEpisode): FollowEpisodeFile {
    let file = files.get(episode);
    if (!file) {
      file = {
        name: fileName(episode.path),
        localSeason: episode.seasonNumber,
        number: episode.number,
        endNumber: episode.endNumber,
      };
      files.set(episode, file);
    }
    return file;
  }

  function recordIssue(season: number | null, episode: EmbyFollowEpisode, reason: UnresolvedRow["reason"]) {
    const file = fileRecord(episode);
    const list = unresolvedBySeason.get(season) ?? new Map<string, UnresolvedRow>();
    list.set(JSON.stringify([reason, file]), { kind: "local", file, reason });
    unresolvedBySeason.set(season, list);
  }

  function unresolved(season: number | null): UnresolvedRow[] {
    return [...(unresolvedBySeason.get(season)?.values() ?? [])].sort(
      (left, right) =>
        (left.file.localSeason ?? 0) - (right.file.localSeason ?? 0) ||
        (left.file.number ?? 0) - (right.file.number ?? 0) ||
        (left.file.name ?? "").localeCompare(right.file.name ?? ""),
    );
  }

  function trackSeason(season: number, match: MatchedFile["match"]) {
    const episodes = bySeason.get(season) ?? new Map<number, MatchedFile[]>();
    bySeason.set(season, episodes);
    return (episode: EmbyFollowEpisode, result: number | ProjectionIssue): void => {
      if (typeof result === "string") return recordIssue(season, episode, result);
      const matches = episodes.get(result) ?? [];
      if (matches.length >= maxFilesPerEpisode) return;
      const file = fileRecord(episode);
      if (
        matches.some(
          (entry) =>
            entry.name === file.name &&
            entry.localSeason === file.localSeason &&
            entry.number === file.number &&
            entry.endNumber === file.endNumber &&
            entry.match === match,
        )
      )
        return;
      matches.push({ ...file, match });
      episodes.set(result, matches);
    };
  }

  function catalogue(season: FollowSeason, result: FollowSeasonResult, checkedDate: string): FollowEpisodeDetail[] {
    const episodeFiles = bySeason.get(season.seasonNumber);
    const missing = new Set(result.missing);
    const rows = season.episodes.map((episode): CatalogueRow => {
      const files = episodeFiles?.get(episode.number) ?? [];
      const airDate = followEpisodeAirDate(episode);
      const releaseStatus = !airDate ? "unknown_air_date" : airDate >= checkedDate ? "scheduled" : "pending";
      const status = files.length ? "owned" : missing.has(episode.number) ? "missing" : releaseStatus;
      return {
        kind: "catalog",
        number: episode.number,
        title: episode.name?.trim().slice(0, 180) || null,
        airDate,
        status,
        files,
      };
    });
    return [...rows, ...unresolved(season.seasonNumber)];
  }

  return { trackSeason, recordIssue, unresolved, catalogue };
}
