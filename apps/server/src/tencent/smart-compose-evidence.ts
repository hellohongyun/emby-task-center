import type { SmartEpisodeAlignment } from "./smart-match-episodes";
import { inferSmartEpisodeAlignments } from "./smart-match-episodes";
import type { SmartEpisodeEvidence, SmartMatchCandidate, SmartMatchWork } from "./smart-match-types";

export interface SmartComposeCandidate extends SmartMatchCandidate {
  identityInventoryComplete?: boolean;
  remoteInventory?: Array<{ season: number; number: number; title?: string | null; durationSeconds?: number | null }>;
}
export interface SmartComposePiece {
  libraryItemId: number;
  season: number;
  sourceStart: number;
  sourceEnd: number;
  episodeOffset: number;
  evidence: string[];
}
function corroborated(work: SmartMatchWork, target: SmartEpisodeEvidence, sourceNumber: number): boolean {
  const source = work.episodes.find((episode) => episode.number === sourceNumber);
  const a = source?.durationSeconds,
    b = target.durationSeconds;
  return (
    typeof a === "number" &&
    typeof b === "number" &&
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    a > 0 &&
    b > 0 &&
    Math.abs(a - b) / Math.max(a, b) <= 0.25
  );
}
function durationSupport(work: SmartMatchWork, candidate: SmartComposeCandidate, offset: number): boolean {
  const source = new Map(work.episodes.map((episode) => [episode.number, episode]));
  let compared = 0,
    agrees = 0;
  for (const episode of candidate.remoteInventory ?? []) {
    const a = source.get(episode.number - offset)?.durationSeconds;
    const fallback = candidate.seasonDetails
      ?.find((season) => season.season === episode.season)
      ?.episodes?.find((item) => item.number === episode.number);
    const b = episode.durationSeconds ?? fallback?.durationSeconds;
    if (
      typeof a !== "number" ||
      typeof b !== "number" ||
      !Number.isFinite(a) ||
      !Number.isFinite(b) ||
      a <= 0 ||
      b <= 0
    )
      continue;
    compared++;
    if (Math.abs(a - b) / Math.max(a, b) <= 0.25) agrees++;
  }
  return compared >= 3 && agrees / compared >= 0.8;
}
function strongOffsets(
  work: SmartMatchWork,
  candidate: SmartComposeCandidate,
  alignments: SmartEpisodeAlignment[],
): number[] {
  const groups = new Map<number, { numbers: Set<number>; run: number; timed: number }>();
  for (const alignment of alignments) {
    const group = groups.get(alignment.offset) ?? { numbers: new Set<number>(), run: 0, timed: 0 };
    const season = candidate.seasonDetails?.find((item) => item.season === alignment.season);
    for (const number of alignment.sourceNumbers) {
      group.numbers.add(number);
      const target = season?.episodes?.find((episode) => episode.number === number + alignment.offset);
      if (target && corroborated(work, target, number)) group.timed++;
    }
    group.run = Math.max(group.run, alignment.longestRun);
    groups.set(alignment.offset, group);
  }
  return [...groups]
    .filter(
      ([offset, group]) =>
        (group.run >= 3 || (group.numbers.size >= 6 && Math.max(...group.numbers) - Math.min(...group.numbers) >= 5)) &&
        group.timed >= 3 &&
        durationSupport(work, candidate, offset),
    )
    .map(([offset]) => offset);
}

/** Actual remote number ranges, not counts, establish the boundaries of absolute-numbered seasons. */
export function composeCandidatePieces(
  work: SmartMatchWork,
  candidate: SmartComposeCandidate,
): SmartComposePiece[] | undefined {
  if (!candidate.identityInventoryComplete || !candidate.remoteInventory?.length || !candidate.embyItemId) return;
  const alignments = inferSmartEpisodeAlignments(work, candidate);
  const remote = candidate.remoteInventory.filter(
    (episode) =>
      Number.isSafeInteger(episode.number) && episode.number > 0 && candidate.seasons.includes(episode.season),
  );
  if (remote.length !== candidate.remoteInventory.length) return;
  const absolute = new Set(remote.map((episode) => episode.number)).size === remote.length;
  const offsets = absolute ? strongOffsets(work, candidate, alignments) : [];
  if (absolute && offsets.length !== 1) return;
  const pieces: SmartComposePiece[] = [];
  for (const season of [...new Set(remote.map((episode) => episode.season))]) {
    const numbers = remote
      .filter((episode) => episode.season === season)
      .map((episode) => episode.number)
      .sort((a, b) => a - b);
    if (new Set(numbers).size !== numbers.length) return;
    const local = alignments.filter(
      (alignment) =>
        alignment.season === season &&
        alignment.longestRun >= 3 &&
        alignment.sourceNumbers.filter((number) => {
          const target = candidate.seasonDetails
            ?.find((entry) => entry.season === season)
            ?.episodes?.find((episode) => episode.number === number + alignment.offset);
          return !!target && corroborated(work, target, number);
        }).length >= 3,
    );
    const offset = absolute ? offsets[0] : local.length === 1 ? local[0].offset : undefined;
    if (offset == null) return;
    const begin = numbers[0] - offset,
      end = numbers.at(-1)! - offset;
    if (begin < 1 || end < begin) return;
    pieces.push({
      libraryItemId: candidate.libraryItemId,
      season,
      sourceStart: begin,
      sourceEnd: end,
      episodeOffset: offset,
      evidence: [
        absolute ? `已验证母作品统一绝对集号偏移 ${offset}` : `第${season}季连续分集标题及独立时长对应`,
        `实际远程第${season}季物理集号 ${numbers[0]}–${numbers.at(-1)} 对应来源 ${begin}–${end}`,
      ],
    });
  }
  return pieces;
}
