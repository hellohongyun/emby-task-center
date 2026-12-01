import type { TencentAnimeSettings } from "@emby-task-center/contracts/tencent-anime";
import type { StoredWork } from "./store";
import { tencentBroadcastYear, tencentDirectoryYearStale } from "./directory-scope";

function archivedFinished(work: StoredWork) {
  return (
    !work.ranks.some((rank) => rank.current) &&
    work.details.episodesComplete &&
    work.details.totalEpisodes != null &&
    work.details.episodes.length === work.details.totalEpisodes &&
    !/每周|每天|更新|抢先|连载/.test(work.details.updateText ?? "")
  );
}

export function tencentDetailFreshnessMs(work: StoredWork, settings: TencentAnimeSettings): number {
  return Math.max(60, (archivedFinished(work) ? 1440 : settings.detailIntervalMinutes) * 4) * 60_000;
}

export function tencentDetailDue(work: StoredWork, settings: TencentAnimeSettings, now: number): boolean {
  if (!work.detailAttemptAt) return true;
  const attempted = Date.parse(work.detailAttemptAt);
  if (!Number.isFinite(attempted)) return true;
  if (tencentDirectoryYearStale(work.details, now) && tencentBroadcastYear(attempted) !== tencentBroadcastYear(now))
    return true;
  const backoff = work.detailError ? 2 ** Math.min(work.detailFailures ?? 0, 4) : 1;
  const interval = archivedFinished(work) ? 1440 : Math.min(settings.detailIntervalMinutes * backoff, 360);
  return now - attempted >= interval * 60_000;
}
