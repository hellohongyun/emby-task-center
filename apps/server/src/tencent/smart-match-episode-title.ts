import type { SmartEpisodeEvidence } from "./smart-match-types";
import { normalizeSmartTitle } from "./smart-match-title";
import { smartDate } from "./smart-match-date";

/** Strip only an exact known work prefix adjacent to a verified episode ordinal. */
export function smartEpisodeStory(
  episode: SmartEpisodeEvidence,
  titles: string[],
  allowShort = false,
  source = false,
): { title: string; short: boolean } | null {
  let raw = (episode.subtitle || episode.title || "").normalize("NFKC").trim();
  const numbered = raw.match(/^(.*?)第\s*(\d+)\s*[集话話回]\s*[:：\-—|｜]?\s*/);
  const names = new Set(titles.map(normalizeSmartTitle));
  const trustedNumber =
    !!numbered && (!normalizeSmartTitle(numbered[1]) || names.has(normalizeSmartTitle(numbered[1])));
  if (trustedNumber) {
    if (Number(numbered![2]) !== episode.number) return null;
    raw = raw.slice(numbered![0].length);
  }
  const title = normalizeSmartTitle(
    raw.replace(/第\s*[\d零一二三四五六七八九十百千]+\s*[集话話回]|\b(?:episode|ep)\s*\d+\b/gi, ""),
  );
  if (
    title.length < (allowShort ? 2 : 4) ||
    /^[\d\p{P}\p{Z}\p{S}]+$/u.test(title) ||
    /^(正片|全集|更新|预告|完整版|episode|season|video|第[\d一二三四五六七八九十]+)$/.test(title)
  )
    return null;
  const short = title.length < 4;
  return short && source && !trustedNumber ? null : { title, short };
}

/** A short story name needs stricter independent support than a long distinctive subtitle. */
export function shortStoryRuntimeConflict(source: SmartEpisodeEvidence, target: SmartEpisodeEvidence): boolean {
  const a = source.durationSeconds,
    b = target.durationSeconds;
  return !!a && !!b && Math.abs(a - b) > Math.max(30, Math.max(a, b) * 0.05);
}
export function shortStoryCorroborated(source: SmartEpisodeEvidence, target: SmartEpisodeEvidence): boolean {
  if (shortStoryRuntimeConflict(source, target)) return false;
  const a = source.durationSeconds,
    b = target.durationSeconds;
  const timed = !!a && !!b && Math.abs(a - b) <= Math.max(30, Math.max(a, b) * 0.05);
  const dateA = smartDate(source.airDate),
    dateB = smartDate(target.airDate);
  return timed || (!!dateA && dateA === dateB);
}
