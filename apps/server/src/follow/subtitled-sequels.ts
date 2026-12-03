import type { FollowFamily } from "@emby-task-center/contracts/follow";
import { hasDisqualifyingFamilyTitle, readFollowSeriesPart, type FollowFamilyEvidence } from "./series-family";
import { mapSources, sourceDate, sourceInteger, sourceRecord, sourceText, sourceTitle } from "./source-values";

const maxHandoffDays = 90;
const maxCandidatePairs = 8;

function canGroup(entry: FollowFamilyEvidence): boolean {
  const titles = [entry.title, entry.originalTitle ?? "", ...(entry.aliases ?? []), ...(entry.localTitles ?? [])];
  return (
    entry.regularSeasons?.includes(1) === true &&
    titles.every((title) => !hasDisqualifyingFamilyTitle(title) && (readFollowSeriesPart(title)?.order ?? 1) === 1)
  );
}

function extendsTitle(base: string, full: string, separator: RegExp): boolean {
  const baseKey = sourceTitle(base);
  if ([...baseKey].length < 2) return false;
  const parts = full.normalize("NFKC").trim().split(separator);
  return parts.slice(1).some((_, index) => {
    return (
      sourceTitle(parts.slice(0, index + 1).join(" ")) === baseKey &&
      sourceTitle(parts.slice(index + 1).join(" ")).length > 0
    );
  });
}

function plausiblePair(root: FollowFamilyEvidence, child: FollowFamilyEvidence): boolean {
  if (root.id === child.id || !root.originalTitle || !child.originalTitle) return false;
  if (!extendsTitle(root.title, child.title, /[:·—–]|\s+-\s+/u)) return false;
  if (!extendsTitle(root.originalTitle, child.originalTitle, /[\s:·—–-]+/u)) return false;
  const rootFirst = sourceDate(root.firstAirDate);
  const rootLast = sourceDate(root.lastAirDate);
  const childFirst = sourceDate(child.firstAirDate);
  if (!rootFirst || !rootLast || !childFirst || rootFirst > rootLast) return false;
  const handoffDays = (Date.parse(childFirst) - Date.parse(rootLast)) / 86_400_000;
  return handoffDays > 0 && handoffDays <= maxHandoffDays;
}

function recurringRoles(payload: unknown, id: number): Map<number, Set<string>> {
  const result = new Map<number, Set<string>>();
  const value = sourceRecord(payload);
  if (value?.id !== id || !Array.isArray(value.cast)) return result;
  for (const rawCredit of value.cast.slice(0, 12)) {
    const credit = sourceRecord(rawCredit);
    const person = sourceInteger(credit?.id);
    if (person == null || !Array.isArray(credit?.roles)) continue;
    for (const rawRole of credit.roles) {
      const role = sourceRecord(rawRole);
      const name = sourceTitle(sourceText(role?.character));
      if (name.length < 3 || (sourceInteger(role?.episode_count) ?? 0) < 2) continue;
      const roles = result.get(person) ?? new Set<string>();
      roles.add(name);
      result.set(person, roles);
    }
  }
  return result;
}

export async function groupSubtitledFollowSequels(
  entries: readonly FollowFamilyEvidence[],
  explicitFamilies: ReadonlyMap<number, FollowFamily>,
  credits: (id: number) => Promise<unknown>,
  signal?: AbortSignal,
): Promise<Map<number, FollowFamily>> {
  const unmatched = entries.filter((entry) => !explicitFamilies.has(entry.id) && canGroup(entry));
  const candidates = unmatched.flatMap((root) =>
    unmatched.filter((child) => plausiblePair(root, child)).map((child) => ({ root, child })),
  );
  const result = new Map<number, FollowFamily>();
  if (candidates.length > maxCandidatePairs) return result;
  const appearances = new Map<number, number>();
  for (const { root, child } of candidates) {
    for (const id of [root.id, child.id]) appearances.set(id, (appearances.get(id) ?? 0) + 1);
  }
  const unique = candidates.filter(
    ({ root, child }) => appearances.get(root.id) === 1 && appearances.get(child.id) === 1,
  );
  await mapSources(unique, 2, async ({ root, child }) => {
    try {
      const [before, after] = await Promise.all([credits(root.id), credits(child.id)]);
      signal?.throwIfAborted();
      const rootRoles = recurringRoles(before, root.id);
      const childRoles = recurringRoles(after, child.id);
      const shared = [...rootRoles].filter(([actor, roles]) =>
        [...roles].some((role) => childRoles.get(actor)?.has(role)),
      );
      if (shared.length < 3) return;
      const family = { key: `tmdb-tv:${root.id}`, title: readFollowSeriesPart(root.title)?.base ?? root.title };
      result.set(root.id, { ...family, order: 1 });
      result.set(child.id, { ...family, order: 2 });
    } catch {
      signal?.throwIfAborted();
    }
  });
  return result;
}
