import type { SmartMatchCandidate, SmartMatchWork, SmartMatchResult } from "./smart-match-types";
import { inferSmartEpisodeAlignments } from "./smart-match-episodes";
import { smartDate } from "./smart-match-date";
import { parseSmartTitle } from "./smart-match-title";

/** Discovery words never establish identity: require independently timed consecutive story anchors. */
export function hasTimedDiscoveryChain(work: SmartMatchWork, candidate: SmartMatchCandidate): boolean {
  const source = new Map(work.episodes.map((episode) => [episode.number, episode]));
  return inferSmartEpisodeAlignments(work, candidate).some((alignment) => {
    const season = candidate.seasonDetails?.find((item) => item.season === alignment.season);
    const numbers = alignment.sourceNumbers
      .filter((number) => {
        const a = source.get(number)?.durationSeconds;
        const b = season?.episodes?.find((episode) => episode.number === number + alignment.offset)?.durationSeconds;
        return (
          typeof a === "number" &&
          typeof b === "number" &&
          Number.isFinite(a) &&
          Number.isFinite(b) &&
          a > 0 &&
          b > 0 &&
          Math.abs(a - b) / Math.max(a, b) <= 0.25
        );
      })
      .sort((a, b) => a - b);
    let run = 0,
      previous = -1;
    for (const number of numbers) {
      run = number === previous + 1 ? run + 1 : 1;
      previous = number;
      if (run >= 3) return true;
    }
    return false;
  });
}

/** For weak name discovery, exact season premiere plus a distinctive runtime sequence can establish identity. */
export function timedPremiereDiscovery(
  work: SmartMatchWork,
  candidate: SmartMatchCandidate,
): SmartMatchResult | undefined {
  const date = smartDate(work.premiereDate);
  if (
    !date ||
    !candidate.embyItemId ||
    (work.year != null && work.year !== Number(date.slice(0, 4))) ||
    !work.episodes.some((episode) => episode.number === 1) ||
    new Set(work.episodes.map((episode) => episode.number)).size !== work.episodes.length
  )
    return;
  const matches = (candidate.seasonDetails ?? []).filter(
    (season) => candidate.seasons.includes(season.season) && smartDate(season.premiereDate) === date,
  );
  if (matches.length !== 1) return;
  const season = matches[0],
    sourceSeason = parseSmartTitle(work.title).season;
  const targetSeason = parseSmartTitle(candidate.title).season;
  if (
    sourceSeason != null &&
    season.season !==
      (targetSeason === sourceSeason && candidate.seasons.length === 1 ? candidate.seasons[0] : sourceSeason)
  )
    return;
  const episodes = season.episodes ?? [];
  if (
    new Set(episodes.map((episode) => episode.number)).size !== episodes.length ||
    episodes.some((episode) => !Number.isSafeInteger(episode.number) || episode.number < 1)
  )
    return;
  const targets = new Map(episodes.map((episode) => [episode.number, episode]));
  let compared = 0,
    agrees = 0,
    longest = 0,
    run = 0,
    previous = -1;
  for (const episode of [...work.episodes].sort((a, b) => a.number - b.number)) {
    if (!Number.isSafeInteger(episode.number) || episode.number < 1) return;
    const a = episode.durationSeconds,
      b = targets.get(episode.number)?.durationSeconds;
    const valid =
      typeof a === "number" &&
      typeof b === "number" &&
      Number.isFinite(a) &&
      Number.isFinite(b) &&
      a > 0 &&
      b > 0 &&
      a <= 86400 &&
      b <= 86400;
    if (!valid) {
      run = 0;
      continue;
    }
    compared++;
    if (Math.abs(a - b) > Math.max(30, Math.max(a, b) * 0.05)) {
      run = 0;
      continue;
    }
    agrees++;
    run = episode.number === previous + 1 ? run + 1 : 1;
    previous = episode.number;
    longest = Math.max(longest, run);
  }
  if (compared < 3 || longest < 3 || agrees / compared < 0.8) return;
  return {
    state: "matched",
    libraryItemId: candidate.libraryItemId,
    season: season.season,
    episodeOffset: 0,
    method: "season_premiere_runtime",
    confidence: "high",
    candidates: [],
    reason: "精确季首播与连续独立时长已验证前缀别名身份",
    evidence: [
      "名称词干仅用于召回，未作为同义词",
      `唯一对应分季首播日期 ${date}`,
      `连续 ${longest} 集独立时长吻合，全部 ${compared} 集可比时长中 ${agrees} 集一致`,
      "源集号从1开始，已核对本地同季编号偏移0",
    ],
  };
}
