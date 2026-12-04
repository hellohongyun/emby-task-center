import type { FollowSeasonResult } from "@emby-task-center/contracts/follow";

export function followSeasonDisplayStatus(
  season: FollowSeasonResult,
): FollowSeasonResult["status"] | "unknown_air_date" {
  const { status, aired, owned, reviewReasons, outsideCatalogCount, missing } = season;
  if (
    status !== "pending" ||
    reviewReasons?.length !== 1 ||
    reviewReasons[0] !== "tmdb_missing_air_dates" ||
    outsideCatalogCount ||
    missing.length
  )
    return status;

  if (!aired) return "unknown_air_date";
  return owned === aired ? "complete" : status;
}
