import type { TmdbSeason } from "./client";

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
function validMetadataDate(value: unknown): value is string | null {
  if (value === null) return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function validSeasonMetadata(value: unknown): value is TmdbSeason[] {
  if (!Array.isArray(value)) return false;
  const seen = new Set<number>();
  return value.every((season) => {
    if (
      !record(season) ||
      !Number.isInteger(season.seasonNumber) ||
      (season.seasonNumber as number) < 0 ||
      !Number.isInteger(season.episodeCount) ||
      (season.episodeCount as number) < 0 ||
      !validMetadataDate(season.airDate) ||
      seen.has(season.seasonNumber as number)
    )
      return false;
    seen.add(season.seasonNumber as number);
    return true;
  });
}
export function parseSeasonMetadata(payload: unknown): TmdbSeason[] {
  if (!record(payload) || !Array.isArray(payload.seasons)) throw new Error("TMDB returned invalid season descriptors.");
  const seasons = payload.seasons.map((season: unknown) => {
    if (!record(season)) throw new Error("TMDB returned invalid season descriptors.");
    return {
      seasonNumber: season.season_number,
      episodeCount: season.episode_count,
      airDate: season.air_date,
      name: typeof season.name === "string" ? season.name : null,
    };
  });
  if (!validSeasonMetadata(seasons)) throw new Error("TMDB returned invalid season descriptors.");
  return seasons;
}
