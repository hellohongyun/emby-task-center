import type { SmartEpisodeEvidence } from "./smart-match-types";
import { smartDate } from "./smart-match-date";

function editSimilarity(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[b.length] / Math.max(a.length, b.length);
}
/** Near episode titles require independent time/date support; edit similarity alone never creates an anchor. */
export function smartEpisodeNearSimilarity(
  a: string,
  b: string,
  source: SmartEpisodeEvidence,
  target: SmartEpisodeEvidence,
): number {
  if (Math.min(a.length, b.length) < 6) return 0;
  const durationA = source.durationSeconds,
    durationB = target.durationSeconds;
  const durationKnown = !!durationA && !!durationB;
  const durationMatch =
    durationKnown &&
    Math.abs(durationA - durationB) <= 300 &&
    Math.abs(durationA - durationB) / Math.max(durationA, durationB) <= 0.25;
  const dateA = smartDate(source.airDate),
    dateB = smartDate(target.airDate);
  const dateMatch = !!dateA && !!dateB && Math.abs(Date.parse(dateA) - Date.parse(dateB)) <= 7 * 86400000;
  if (!durationMatch && !dateMatch) return 0;
  if (durationKnown && !durationMatch) return 0;
  let common = false;
  for (let start = 0; start <= a.length - 4; start++)
    if (b.includes(a.slice(start, start + 4))) {
      common = true;
      break;
    }
  if (!common) return 0;
  const score = editSimilarity(a, b);
  return score >= 0.74 ? score : 0;
}
