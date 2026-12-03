import type { FollowFamily } from "@emby-task-center/contracts/follow";
import { seasonHints } from "./season-evidence";
import { sourceDate, sourceTitle } from "./source-values";

export interface FollowFamilyEvidence {
  id: number;
  title: string;
  originalTitle?: string;
  aliases?: readonly string[];
  localTitles?: readonly string[];
  year?: number | null;
  firstAirDate?: string | null;
  lastAirDate?: string | null;
  regularSeasons?: readonly number[];
}

const partMarker =
  /第\s*(?<han>[\d零〇一二两三四五六七八九十百]+)\s*[季期部篇](?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?:(?:season|part)\s+(?<word>\d{1,3}|[ivx]+)|s\s*(?<short>\d{1,3}))(?![\p{L}\p{N}])/giu;
const roman = [
  "",
  "I",
  "II",
  "III",
  "IV",
  "V",
  "VI",
  "VII",
  "VIII",
  "IX",
  "X",
  "XI",
  "XII",
  "XIII",
  "XIV",
  "XV",
  "XVI",
  "XVII",
  "XVIII",
  "XIX",
  "XX",
];
const disqualified =
  /外[传傳]|前[传傳]|衍生|特[别別]篇|重[制製]版|重拍版|重[启啟]版|リメイク|スピンオフ|\b(?:spin[- ]?off|prequel|remake|reboot|specials?)\b/iu;

export function hasDisqualifyingFamilyTitle(title: string): boolean {
  return disqualified.test(title);
}

function baseKey(title: string): string {
  const key = sourceTitle(title);
  return [...key].length >= 2 && !/^(?:series|season|part|tvshow|unknown|剧集|动画|未知|未知作品)$/u.test(key)
    ? key
    : "";
}

/** Extract explicit season or part headings. A bare title number is not an ordinal. */
export function readFollowSeriesPart(title: string): { base: string; order: number } | null {
  const heading = title.normalize("NFKC").trim();
  if (hasDisqualifyingFamilyTitle(heading)) return null;
  const matches = [...heading.matchAll(partMarker)];
  if (matches.length !== 1) return null;
  const [{ index, groups }] = matches;
  const token = groups?.word ?? groups?.short;
  const order = groups?.han
    ? seasonHints(`第${groups.han}季`)[0]
    : token && /^\d+$/u.test(token)
      ? Number(token)
      : roman.indexOf(token?.toUpperCase() ?? "");
  const base = heading.slice(0, index).replace(/[\s._:：·—–\-([【]+$/u, "");
  return order && order > 0 && order < 1000 && baseKey(base) ? { base, order } : null;
}

function dateOrder(left: FollowFamilyEvidence, right: FollowFamilyEvidence): number {
  const leftDate = sourceDate(left.firstAirDate);
  const rightDate = sourceDate(right.firstAirDate);
  if (leftDate && rightDate) return leftDate.localeCompare(rightDate);
  const leftYear = leftDate ? Number(leftDate.slice(0, 4)) : left.year;
  const rightYear = rightDate ? Number(rightDate.slice(0, 4)) : right.year;
  return leftYear && rightYear ? leftYear - rightYear : 0;
}

function rawTitles(entry: FollowFamilyEvidence): string[] {
  return [entry.title, entry.originalTitle ?? "", ...(entry.aliases ?? [])].filter(Boolean);
}

function partClaims(titles: readonly string[]) {
  return titles.flatMap((title) => {
    const part = readFollowSeriesPart(title);
    return part ? [{ order: part.order, base: baseKey(part.base) }] : [];
  });
}

function hasSubtitle(title: string, base: string): boolean {
  const split = title.normalize("NFKC").split(/[:：·—–]|\s-\s/u, 2);
  return split.length === 2 && baseKey(split[0]!) === base && !!baseKey(split[1]!);
}

/**
 * Separate catalogues can be presented together after corroborating an explicit
 * ordinal, existing root catalogue, and chronology. This map never changes the
 * work ID or inventory used to calculate an episode gap.
 */
export function groupFollowFamilies(entries: readonly FollowFamilyEvidence[]): Map<number, FollowFamily> {
  const anchors = new Map<string, Set<FollowFamilyEvidence>>();
  const rootNames = new Map<FollowFamilyEvidence, Set<string>>();
  for (const entry of entries) {
    const official = rawTitles(entry);
    if (!entry.regularSeasons?.includes(1) || official.some(hasDisqualifyingFamilyTitle)) continue;
    if (partClaims(official).some((part) => part.order > 1)) continue;
    const names = new Set<string>();
    for (const title of official) {
      const key = baseKey(readFollowSeriesPart(title)?.base ?? title);
      if (!key) continue;
      names.add(key);
      const alternatives = anchors.get(key) ?? new Set<FollowFamilyEvidence>();
      alternatives.add(entry);
      anchors.set(key, alternatives);
    }
    rootNames.set(entry, names);
  }

  const children = new Map<FollowFamilyEvidence, Array<{ entry: FollowFamilyEvidence; order: number }>>();
  for (const entry of entries) {
    const official = rawTitles(entry);
    const local = entry.localTitles ?? [];
    if ([...official, ...local].some(hasDisqualifyingFamilyTitle)) continue;
    const officialClaims = partClaims(official);
    const localClaims = partClaims(local);
    const claims = [...officialClaims, ...localClaims];
    const orders = new Set(claims.map((claim) => claim.order));
    const order = orders.size === 1 ? claims[0]?.order : undefined;
    if (!order || order <= 1) continue;

    const possible = new Set<FollowFamilyEvidence>();
    for (const { base } of claims) {
      for (const root of anchors.get(base) ?? []) {
        if (root.id === entry.id || dateOrder(root, entry) >= 0) continue;
        const names = rootNames.get(root)!;
        const corroborated =
          officialClaims.some((claim) => names.has(claim.base)) ||
          [...names].some((name) => official.some((title) => hasSubtitle(title, name)));
        if (corroborated) possible.add(root);
      }
    }
    if (possible.size !== 1) continue;
    const root = [...possible][0]!;
    if (root.regularSeasons?.includes(order)) continue;
    const members = children.get(root) ?? [];
    members.push({ entry, order });
    children.set(root, members);
  }

  const result = new Map<number, FollowFamily>();
  for (const [root, members] of children) {
    const counts = new Map<number, number>();
    for (const { order } of members) counts.set(order, (counts.get(order) ?? 0) + 1);
    const ordered = members.filter(({ order }) => counts.get(order) === 1).sort((a, b) => a.order - b.order);
    if (
      !ordered.length ||
      ordered.some(({ entry }, index) => index > 0 && dateOrder(ordered[index - 1]!.entry, entry) >= 0)
    )
      continue;
    const family = { key: `tmdb-tv:${root.id}`, title: readFollowSeriesPart(root.title)?.base ?? root.title };
    result.set(root.id, { ...family, order: 1 });
    for (const { entry, order } of ordered) result.set(entry.id, { ...family, order });
  }
  return result;
}
