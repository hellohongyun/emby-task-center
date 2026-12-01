import type { TencentEpisode } from "@emby-task-center/contracts/tencent-anime";
import type { InventoryCandidate } from "./match";
import { smartDate } from "./smart-match-date";
import { durationAgrees } from "./logical-inventory-evidence";

export interface PeriodFact {
  season: number;
  number: number;
  title: string;
  date: string | null;
  issue: number | null;
  half: "上" | "下" | null;
  duration?: number | null;
  extra: boolean;
}
const issueOf = (title: string) => {
  const value = title.normalize("NFKC").match(/第\s*(\d{1,4})\s*期/);
  return value && Number(value[1]) > 0 ? Number(value[1]) : null;
};
function dateOf(title: string): string | null {
  const match = title.match(/(?<!\d)((?:19|20)\d{2})[-/.年]?(\d{2})[-/.月]?(\d{2})(?:日|期)?(?!\d)/);
  return match ? smartDate(`${match[1]}-${match[2]}-${match[3]}`) : null;
}
export function readPeriodFacts(candidate: InventoryCandidate): PeriodFact[] {
  return (candidate.remoteInventory ?? []).map((row) => {
    const metadata = candidate.seasonDetails
      ?.find((season) => season.season === row.season)
      ?.episodes?.find((episode) => episode.number === row.number);
    const title = row.title || metadata?.title || "";
    const half = title
      .normalize("NFKC")
      .match(
        /(?:第\s*\d+\s*期|(?:19|20)\d{2}[-/.年]?\d{2}[-/.月]?\d{2}(?:日|期)?|正片)\s*[:：\-—(（]?\s*([上下])(?:半|部|集)?(?:[)）\s:：]|$)/,
      )?.[1];
    return {
      season: row.season,
      number: row.number,
      title,
      date: dateOf(title) ?? smartDate(row.airDate ?? metadata?.airDate),
      issue: issueOf(title),
      half: half === "上" || half === "下" ? half : null,
      duration: row.durationSeconds ?? metadata?.durationSeconds,
      extra: /加更|纯享|純享|花絮|幕后|幕後|预告|預告|先导|先導|精编|精編/.test(title),
    };
  });
}
export function periodCoverage(episode: TencentEpisode, rows: PeriodFact[], scopeKnown: boolean) {
  const p = episode.period;
  const ordinary = rows.filter((row) => !row.extra);
  const matches = ordinary.filter((row) => {
    if (p?.date && row.date && p.date !== row.date) return false;
    if (p?.issue && row.issue && p.issue !== row.issue) return false;
    return !!((p?.date && p.date === row.date) || (scopeKnown && p?.issue && p.issue === row.issue));
  });
  const present = (facts: PeriodFact[]) => ({ state: "present" as const, rows: facts });
  const unknown = () => ({ state: "unknown" as const, rows: [] as PeriodFact[] });
  let verifiedParts: PeriodFact[] = [];
  if (episode.parts?.length) {
    const full = matches.filter((row) => !row.half && durationAgrees(episode.durationSeconds, row.duration));
    if (full.length === 1) return present(full);
    if (full.length > 1) return unknown();
    const halfAgrees = (part: NonNullable<TencentEpisode["parts"]>[number], row: PeriodFact) =>
      row.half === part.label &&
      (part.durationSeconds == null || row.duration == null || durationAgrees(part.durationSeconds, row.duration));
    const halves = episode.parts.map((part) => matches.filter((row) => halfAgrees(part, row)));
    if (halves.some((facts) => facts.length > 1)) return unknown();
    verifiedParts = halves.flat();
    if (
      halves.every((facts) => facts.length === 1) &&
      new Set(halves.flat().map((row) => `${row.season}:${row.number}`)).size === episode.parts.length
    )
      return present(halves.flat());
    if (matches.some((row) => !row.half)) return unknown();
    if (matches.some((row) => episode.parts!.some((part) => part.label === row.half && !halfAgrees(part, row))))
      return unknown();
  } else {
    if (matches.length === 1 && !matches[0].half) {
      const row = matches[0];
      return episode.durationSeconds != null &&
        row.duration != null &&
        !durationAgrees(episode.durationSeconds, row.duration)
        ? unknown()
        : present(matches);
    }
    if (matches.length) return unknown();
  }
  const classified =
    scopeKnown &&
    ordinary.every((row) => (p?.date ? !!row.date || (!!p.issue && row.issue != null) : row.issue != null));
  return { state: classified ? ("absent" as const) : ("unknown" as const), rows: classified ? verifiedParts : [] };
}
