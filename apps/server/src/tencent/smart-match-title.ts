import type { SmartContentKind, SmartMatchCandidate, SmartMatchWork } from "./smart-match-types";

export function normalizeSmartTitle(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s·:：,，。!！?？\-—_《》「」()（）【】[\]]/g, "");
}
function chineseNumber(value: string): number | null {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = "零一二三四五六七八九";
  if (value === "两") return 2;
  if (value.length === 1 && digits.includes(value)) return digits.indexOf(value);
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(value)) {
    const [tens, units] = value.split("十");
    return (tens ? digits.indexOf(tens) : 1) * 10 + (units ? digits.indexOf(units) : 0);
  }
  return null;
}
export function parseSmartTitle(title: string) {
  let value = title.normalize("NFKC").replace(/[[(（【]\s*(?:19|20)\d{2}\s*[\])）】]\s*$/, "");
  const kind: SmartContentKind = /动态漫(?:画)?|motion\s*comic/i.test(value)
    ? "motion_comic"
    : /真人版|真人剧|电视剧|剧版|\(真人\)|(?:^|\s)真人(?:\s|$)|live[ -]?action/i.test(value)
      ? "live_action"
      : /动画版|动漫版|\(动画\)/.test(value)
        ? "animation"
        : "unknown";
  const match = value.match(/第\s*([\d零一二两三四五六七八九十]+)\s*季|\bseason\s*(\d+)\b|\bs(\d{1,2})\s*$/i);
  const season = match ? chineseNumber(match[1] ?? match[2] ?? match[3]) : null;
  value = value
    .replace(/第\s*[\d零一二两三四五六七八九十]+\s*季|\bseason\s*\d+\b|\bs\d{1,2}\s*$/gi, "")
    .replace(
      /动态漫画|动态漫|motion\s*comic|真人版|真人剧|电视剧|剧版|\(真人\)|(?:^|\s)真人(?:\s|$)|live[ -]?action|动画版|动漫版|\(动画\)/gi,
      "",
    )
    .replace(/半年番|年番|季播版/g, "")
    .trim();
  const chapter =
    value.match(/^(.+?)[:：]([^:：]+)$/) ??
    value.match(/^([\u4e00-\u9fff][\u4e00-\u9fff\d]+)\s+([\u4e00-\u9fff]{2,12})$/) ??
    value.match(/^(.{2,}?)(特别篇|前传|外传|缘起|序章)$/);
  return {
    base: normalizeSmartTitle(chapter?.[1] ?? value),
    chapter: chapter ? normalizeSmartTitle(chapter[2]) : null,
    full: normalizeSmartTitle(value),
    season,
    kind,
  };
}
export function smartEntityKeys(value: Pick<SmartMatchWork, "title" | "aliases">): string[] {
  return [
    ...new Set(
      [value.title, ...(value.aliases ?? [])]
        .flatMap((title) => {
          const parsed = parseSmartTitle(title);
          return [parsed.full, parsed.base];
        })
        .filter(Boolean),
    ),
  ];
}
export function createTencentSmartCandidateIndex<T extends SmartMatchCandidate>(candidates: T[]) {
  const index = new Map<string, T[]>();
  for (const candidate of candidates)
    for (const key of smartEntityKeys(candidate)) {
      const values = index.get(key) ?? [];
      values.push(candidate);
      index.set(key, values);
    }
  return index;
}
export function discoverTencentSmartCandidates<T extends SmartMatchCandidate>(
  work: SmartMatchWork,
  candidates: T[] | Map<string, T[]>,
): T[] {
  const index = candidates instanceof Map ? candidates : createTencentSmartCandidateIndex(candidates);
  const keys = [...smartEntityKeys(work), ...(work.relatedTitles ?? []).flatMap((title) => smartEntityKeys({ title }))];
  const initial = [...new Set(keys.flatMap((key) => index.get(key) ?? []))];
  const full = new Set([work.title, ...(work.aliases ?? [])].map((title) => parseSmartTitle(title).full));
  const bridges = initial.flatMap((candidate) =>
    [candidate.title, ...candidate.aliases].flatMap((title) => {
      const parsed = parseSmartTitle(title);
      return full.has(parsed.full) ? [parsed.base] : [];
    }),
  );
  if (initial.length) return [...new Set([...initial, ...bridges.flatMap((key) => index.get(key) ?? [])])];
  // Added-prefix aliases are discovery only. Do not expand arbitrary title prefixes or short common words.
  const stems = [work.title, ...(work.aliases ?? [])].flatMap((title) => {
    const normalized = normalizeSmartTitle(title);
    const chapter = normalized.match(/^([\p{Script=Han}]{3,}?)之[\p{Script=Han}]{2,}$/u);
    return [normalized, parseSmartTitle(title).full, ...(chapter ? [chapter[1]] : [])].filter((stem) =>
      /^[\p{Script=Han}]{3,}$/u.test(stem),
    );
  });
  return [
    ...new Set([...index].flatMap(([key, entries]) => (stems.some((stem) => key.endsWith(stem)) ? entries : []))),
  ];
}

/** Weak suffix discovery cannot use date/year-only identity shortcuts. */
export function hasExplicitSmartRelationship(work: SmartMatchWork, candidate: SmartMatchCandidate): boolean {
  const candidateKeys = smartEntityKeys(candidate);
  return (
    (!!work.tmdbId && candidate.tmdbId === work.tmdbId) ||
    [...smartEntityKeys(work), ...(work.relatedTitles ?? []).flatMap((title) => smartEntityKeys({ title }))].some(
      (key) => candidateKeys.includes(key),
    )
  );
}
export function smartVersionConflict(work: SmartMatchWork, candidate: SmartMatchCandidate): boolean {
  const source = parseSmartTitle(work.title),
    target = parseSmartTitle(candidate.title);
  const sourceKind = source.kind !== "unknown" ? source.kind : work.contentKind;
  const targetKind = target.kind !== "unknown" ? target.kind : candidate.contentKind;
  if ((sourceKind === "motion_comic" || targetKind === "motion_comic") && sourceKind !== targetKind) return true;
  if ((source.kind === "live_action" || target.kind === "live_action") && sourceKind !== targetKind) return true;
  return (
    !!sourceKind && !!targetKind && sourceKind !== "unknown" && targetKind !== "unknown" && sourceKind !== targetKind
  );
}
