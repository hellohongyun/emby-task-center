import type { TencentEpisode, TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import type { StoredWork } from "./store";

export const tencentBroadcastYear = (now: number) =>
  Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", year: "numeric" }).format(new Date(now)));
export const tencentDirectoryYearStale = (details: TencentWorkDetails, now: number) =>
  !!details.directoryScope && details.directoryScope.year !== tencentBroadcastYear(now);
export const tencentEpisodeSeenKey = (details: TencentWorkDetails, number: number) =>
  details.directoryScope ? `${details.directoryScope.year}:${number}` : String(number);
export const tencentPartSeenKey = (details: TencentWorkDetails, episode: TencentEpisode, partId: string) =>
  `part:${tencentEpisodeSeenKey(details, episode.number)}:${partId}`;
export function tencentEpisodeSeenAt(work: StoredWork, episode: TencentEpisode): number {
  const values = [work.episodeFirstSeen[tencentEpisodeSeenKey(work.details, episode.number)] ?? work.firstSeenAt];
  for (const part of episode.parts ?? []) {
    const seen = work.episodeFirstSeen[tencentPartSeenKey(work.details, episode, part.id)];
    if (seen != null) values.push(seen);
  }
  return Math.max(...values.map((value) => Date.parse(value)));
}
