import type { SmartMatchCandidate, SmartMatchResult, SmartMatchWork } from "./smart-match-types";
import { parseSmartTitle, smartEntityKeys, smartVersionConflict } from "./smart-match-title";
import { smartDate } from "./smart-match-episodes";

/** Logical parent/season identity only; callers must verify the absence against a fresh full Emby season snapshot. */
export function inferSmartMissingSeason(
  work: SmartMatchWork,
  candidate: SmartMatchCandidate,
): SmartMatchResult | undefined {
  const source = parseSmartTitle(work.title),
    target = parseSmartTitle(candidate.title);
  const number = source.season,
    premiere = smartDate(work.premiereDate);
  if (
    number == null ||
    number < 2 ||
    candidate.seasons.includes(number) ||
    !candidate.seasons.includes(number - 1) ||
    target.season != null ||
    !candidate.embyItemId ||
    !premiere ||
    work.year !== Number(premiere.slice(0, 4)) ||
    !work.episodes.some((episode) => episode.number === 1) ||
    smartVersionConflict(work, candidate) ||
    !smartEntityKeys(work).some((key) => smartEntityKeys(candidate).includes(key))
  )
    return;
  const reliableId = !!work.tmdbId && work.tmdbId === candidate.tmdbId;
  const versionKnown =
    work.contentKind != null && work.contentKind !== "unknown" && work.contentKind === candidate.contentKind;
  if (!reliableId && !versionKnown) return;
  const anchor = work.verifiedRelatedSeasons?.find(
    (entry) =>
      entry.season < number &&
      candidate.seasons.includes(entry.season) &&
      (entry.embyItemId === candidate.embyItemId || (!!entry.tmdbId && entry.tmdbId === candidate.tmdbId)),
  );
  if (!reliableId && !anchor) return;
  return {
    state: "matched",
    libraryItemId: candidate.libraryItemId,
    season: number,
    seasonMissing: true,
    episodeOffset: 0,
    method: "explicit_missing_season",
    confidence: "high",
    reason: "已确认母作品与明确季号，等待复核当前季是否实际缺失",
    evidence: [
      "基础作品名与内容版本一致",
      anchor ? `同组第${anchor.season}季已验证属于此 Emby 母作品` : "TMDB 母作品身份一致",
      `腾讯明确标记第${number}季并从第1集开始，首播日期为 ${premiere}`,
      `当前目录未包含第${number}季，不能用其他季替代`,
    ],
    candidates: [],
  };
}
