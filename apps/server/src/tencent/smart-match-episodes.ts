import type { SmartEpisodeEvidence, SmartMatchCandidate, SmartMatchWork } from "./smart-match-types";
import { smartEntityKeys } from "./smart-match-title";
import { smartEpisodeNearSimilarity } from "./smart-match-similarity";
import { smartDate } from "./smart-match-date";
import { smartEpisodeStory, shortStoryCorroborated, shortStoryRuntimeConflict } from "./smart-match-episode-title";
export { smartDate } from "./smart-match-date";
export interface SmartEpisodeAlignment {
  season: number;
  offset: number;
  sourceNumbers: number[];
  longestRun: number;
  evidence: string[];
  approximateCount?: number;
}
export function inferSmartEpisodeAlignments(
  work: SmartMatchWork,
  candidate: SmartMatchCandidate,
): SmartEpisodeAlignment[] {
  const shortDocumentary =
    work.contentKind === "documentary" &&
    candidate.contentKind === "documentary" &&
    smartEntityKeys(work).some((key) => smartEntityKeys(candidate).includes(key));
  const sourceTitles = new Map<string, SmartEpisodeEvidence[]>();
  for (const episode of work.episodes) {
    const title = smartEpisodeStory(episode, [work.title, ...(work.aliases ?? [])], shortDocumentary, true)?.title;
    if (!title) continue;
    const group = sourceTitles.get(title) ?? [];
    group.push(episode);
    sourceTitles.set(title, group);
  }
  const targetTitles = new Map<string, Array<{ season: number; episode: SmartEpisodeEvidence }>>();
  for (const season of candidate.seasonDetails ?? [])
    for (const episode of season.episodes ?? []) {
      const title = smartEpisodeStory(episode, [candidate.title, ...candidate.aliases], shortDocumentary)?.title;
      if (!title || !candidate.seasons.includes(season.season)) continue;
      const group = targetTitles.get(title) ?? [];
      group.push({ season: season.season, episode });
      targetTitles.set(title, group);
    }
  const alignments = new Map<string, SmartEpisodeAlignment>();
  const uncorroboratedShorts = new Map<string, Set<number>>();
  for (const [title, sources] of sourceTitles) {
    let targets = targetTitles.get(title);
    let approximate = false;
    if (!targets && sources.length === 1) {
      const ranked = [...targetTitles.entries()]
        .flatMap(([targetTitle, entries]) =>
          entries.length === 1
            ? [
                {
                  target: entries[0],
                  score: smartEpisodeNearSimilarity(title, targetTitle, sources[0], entries[0].episode),
                },
              ]
            : [],
        )
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score);
      if (ranked[0] && (!ranked[1] || ranked[0].score - ranked[1].score >= 0.08)) {
        targets = [ranked[0].target];
        approximate = true;
      }
    }
    if (sources.length !== 1 || targets?.length !== 1) continue;
    const source = sources[0],
      target = targets[0];
    if (title.length < 4 && shortStoryRuntimeConflict(source, target.episode)) continue;
    if (
      !Number.isInteger(source.number) ||
      !Number.isInteger(target.episode.number) ||
      source.number < 1 ||
      target.episode.number < 1
    )
      continue;
    const sourceDate = smartDate(source.airDate),
      targetDate = smartDate(target.episode.airDate);
    if (sourceDate && targetDate && Math.abs(Date.parse(sourceDate) - Date.parse(targetDate)) > 7 * 86400000) continue;
    const durationA = source.durationSeconds,
      durationB = target.episode.durationSeconds;
    if (durationA && durationB && Math.abs(durationA - durationB) / Math.max(durationA, durationB) > 0.4) continue;
    const offset = target.episode.number - source.number,
      key = `${target.season}:${offset}`;
    const group = alignments.get(key) ?? {
      season: target.season,
      offset,
      sourceNumbers: [],
      longestRun: 0,
      evidence: [],
    };
    group.sourceNumbers.push(source.number);
    if (title.length < 4 && !shortStoryCorroborated(source, target.episode)) {
      const shorts = uncorroboratedShorts.get(key) ?? new Set<number>();
      shorts.add(source.number);
      uncorroboratedShorts.set(key, shorts);
    }
    group.approximateCount = (group.approximateCount ?? 0) + (approximate ? 1 : 0);
    group.evidence.push(
      `腾讯第${source.number}集与 Emby S${target.season}E${target.episode.number} 的分集标题${approximate ? "近似且有独立时长或日期佐证" : "一致"}`,
    );
    if (sourceDate && targetDate && sourceDate === targetDate) group.evidence.push(`第${source.number}集首播日期一致`);
    alignments.set(key, group);
  }
  for (const [key, group] of alignments) {
    group.sourceNumbers = [...new Set(group.sourceNumbers)].sort((a, b) => a - b);
    let run = 0,
      previous = -1;
    for (const number of group.sourceNumbers) {
      run = number === previous + 1 ? run + 1 : 1;
      group.longestRun = Math.max(group.longestRun, run);
      previous = number;
    }
    if (
      uncorroboratedShorts.has(key) &&
      (group.longestRun < 5 ||
        uncorroboratedShorts.get(key)!.size < 5 ||
        group.sourceNumbers.length < Math.ceil(work.episodes.length * 0.8))
    ) {
      group.sourceNumbers = group.sourceNumbers.filter((number) => !uncorroboratedShorts.get(key)!.has(number));
      group.evidence = group.evidence.filter((line) => {
        const number = line.match(/^腾讯第(\d+)集/);
        return !number || !uncorroboratedShorts.get(key)!.has(Number(number[1]));
      });
      group.longestRun = 0;
      let previous = -1,
        run = 0;
      for (const number of group.sourceNumbers) {
        run = number === previous + 1 ? run + 1 : 1;
        group.longestRun = Math.max(group.longestRun, run);
        previous = number;
      }
    } else if (uncorroboratedShorts.has(key)) {
      group.evidence.unshift("同名纪录片至少五个不同短故事标题连续对应，且覆盖至少八成已上线源集");
    }
  }
  return [...alignments.values()].filter((group) => group.sourceNumbers.length > 0);
}
