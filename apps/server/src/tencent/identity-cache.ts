import { sql } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import type { InventoryCandidate } from "./match";
import type { TencentIdentityEvidence, TencentIdentityProvider } from "./identity-provider";
import type { StoredWork } from "./store";
import { createTencentSmartCandidateIndex, discoverTencentSmartCandidates, parseSmartTitle } from "./smart-match-title";
import { isTencentCompilation } from "./work-version";
import { sourceContentKind } from "./content-kind";

interface Cached {
  revision: number;
  identity: string;
  attemptedAt: number;
  fetchedAt?: number;
  evidence?: TencentIdentityEvidence;
  error?: string;
}
const keyOf = (item: InventoryCandidate) => `${item.rootId}:${item.embyItemId}`;
// Derived classification must not turn into a different source identity after applying the cache.
const appliedEvidence = new WeakMap<
  InventoryCandidate,
  {
    sourceKind: InventoryCandidate["contentKind"];
    derivedKind: InventoryCandidate["contentKind"];
    seasons: InventoryCandidate["seasonDetails"];
  }
>();
const identityOf = (item: InventoryCandidate) =>
  JSON.stringify([
    item.tmdbId,
    item.title,
    item.year,
    [...new Set(item.seasons)].sort((a, b) => a - b),
    appliedEvidence.get(item)?.derivedKind === item.contentKind
      ? appliedEvidence.get(item)?.sourceKind
      : item.contentKind,
  ]);
function clearApplied(item: InventoryCandidate) {
  const applied = appliedEvidence.get(item);
  if (!applied) return;
  if (item.seasonDetails === applied.seasons) delete item.seasonDetails;
  if (item.contentKind === applied.derivedKind) item.contentKind = applied.sourceKind;
  delete item.identityFetchedAt;
  delete item.identityInventoryComplete;
  delete item.remoteInventory;
  appliedEvidence.delete(item);
}
const optionalString = (value: unknown) => value == null || typeof value === "string";
function cachedRecord(value: unknown): value is Cached {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value as Cached;
  if (
    entry.revision !== 1 ||
    typeof entry.identity !== "string" ||
    !Number.isFinite(entry.attemptedAt) ||
    (entry.fetchedAt !== undefined && !Number.isFinite(entry.fetchedAt)) ||
    (entry.error !== undefined && typeof entry.error !== "string")
  )
    return false;
  if (entry.evidence === undefined) return true;
  const evidence = entry.evidence;
  return (
    !!evidence &&
    Array.isArray(evidence.seasons) &&
    (evidence.inventoryComplete === undefined || typeof evidence.inventoryComplete === "boolean") &&
    (evidence.inventory === undefined ||
      (Array.isArray(evidence.inventory) &&
        evidence.inventory.every(
          (episode) =>
            Number.isSafeInteger(episode.season) &&
            episode.season > 0 &&
            Number.isSafeInteger(episode.number) &&
            episode.number > 0 &&
            optionalString(episode.title) &&
            optionalString(episode.airDate) &&
            (episode.durationSeconds == null ||
              (Number.isFinite(episode.durationSeconds) && episode.durationSeconds > 0)),
        ))) &&
    (evidence.contentKind === undefined ||
      ["animation", "live_action", "motion_comic", "variety", "documentary", "unknown"].includes(
        evidence.contentKind,
      )) &&
    evidence.seasons.every(
      (season) =>
        !!season &&
        Number.isSafeInteger(season.season) &&
        season.season > 0 &&
        optionalString(season.title) &&
        optionalString(season.premiereDate) &&
        (season.premiereYear == null || Number.isSafeInteger(season.premiereYear)) &&
        (season.episodeCount == null || (Number.isSafeInteger(season.episodeCount) && season.episodeCount >= 0)) &&
        (season.aliases === undefined ||
          (Array.isArray(season.aliases) && season.aliases.every((alias) => typeof alias === "string"))) &&
        (season.episodes === undefined ||
          (Array.isArray(season.episodes) &&
            season.episodes.every(
              (episode) =>
                !!episode &&
                Number.isSafeInteger(episode.number) &&
                episode.number > 0 &&
                optionalString(episode.title) &&
                optionalString(episode.subtitle) &&
                optionalString(episode.airDate) &&
                (episode.durationSeconds == null ||
                  (Number.isFinite(episode.durationSeconds) && episode.durationSeconds > 0)),
            ))),
    )
  );
}
function records(database: AppDatabase) {
  const result = new Map<string, Cached>();
  for (const row of database.all<{ key: string; payload_json: string }>(
    sql`SELECT key,payload_json FROM tencent_anime_identity_cache`,
  )) {
    try {
      const parsed: unknown = JSON.parse(row.payload_json);
      if (cachedRecord(parsed)) result.set(row.key, parsed);
    } catch {
      /* Rebuild invalid derived evidence. */
    }
  }
  return result;
}
export function applyTencentIdentityCache(database: AppDatabase, items: InventoryCandidate[], now: number) {
  const saved = records(database);
  for (const item of items) {
    const entry = saved.get(keyOf(item));
    if (
      !entry ||
      entry.revision !== 1 ||
      entry.identity !== identityOf(item) ||
      entry.fetchedAt === undefined ||
      entry.error ||
      now < entry.fetchedAt ||
      now - entry.fetchedAt > 24 * 3600_000
    ) {
      clearApplied(item);
      continue;
    }
    clearApplied(item);
    const sourceKind = item.contentKind;
    item.seasonDetails = entry.evidence?.seasons;
    item.contentKind = entry.evidence?.contentKind ?? item.contentKind;
    item.identityFetchedAt = entry.fetchedAt;
    const inventoryCurrent = item.inventoryScannedAt == null || entry.fetchedAt >= item.inventoryScannedAt;
    item.identityInventoryComplete = inventoryCurrent && entry.evidence?.inventoryComplete === true;
    item.remoteInventory = inventoryCurrent ? entry.evidence?.inventory : undefined;
    appliedEvidence.set(item, { sourceKind, derivedKind: item.contentKind, seasons: item.seasonDetails });
  }
}

/** Source neighbors are discovery evidence only; the matcher must still prove the selected season. */
export function smartWorkOf(work: StoredWork, knownWorks?: Map<string, StoredWork>) {
  return {
    ...work.details,
    // A later platform broadcast is not the original premiere of a work with an explicit earlier release year.
    premiereDate:
      work.details.premiereDate &&
      work.details.year != null &&
      Number(work.details.premiereDate.slice(0, 4)) !== work.details.year
        ? null
        : work.details.premiereDate,
    contentKind: sourceContentKind(work.details.category),
    relatedTitles: work.details.relatedWorks
      ?.map((item) => knownWorks?.get(item.id)?.details.title || item.title)
      .filter((title) => title.length >= 4 && !isTencentCompilation(title)),
    episodes: work.details.episodes.map((episode) => ({ ...episode, title: episode.subtitle || episode.title })),
  };
}
export function tencentIdentityDue(
  database: AppDatabase,
  works: StoredWork[],
  inventory: InventoryCandidate[],
  now: number,
) {
  const saved = records(database);
  const index = createTencentSmartCandidateIndex(inventory);
  const knownWorks = new Map(works.map((work) => [work.details.id, work]));
  const selected = new Map<string, InventoryCandidate>();
  for (const work of works) {
    if (work.binding.mode !== "auto" || work.details.feature || isTencentCompilation(work.details.title)) continue;
    const candidates = discoverTencentSmartCandidates(smartWorkOf(work, knownWorks), index);
    const compositeProbe = candidates.length > 1 && work.details.episodes.length > 0;
    for (const item of candidates) {
      if (!item.embyItemId || !item.valid) continue;
      const entry = saved.get(keyOf(item));
      const requested = parseSmartTitle(work.details.title).season;
      const missingSeasonProbe = requested != null && !item.seasons.includes(requested);
      const partsProbe =
        work.details.category === "variety" ||
        work.details.episodes.some((episode) => episode.parts?.length || episode.period);
      const runtimeMissing =
        partsProbe && !entry?.evidence?.inventory?.some((episode) => episode.durationSeconds != null);
      const verificationExpired =
        (missingSeasonProbe || partsProbe || compositeProbe) &&
        (!entry?.evidence?.inventoryComplete ||
          entry.fetchedAt == null ||
          now - entry.fetchedAt >= 15 * 60_000 ||
          (item.inventoryScannedAt != null && entry.fetchedAt < item.inventoryScannedAt));
      if (
        entry &&
        entry.revision === 1 &&
        entry.identity === identityOf(item) &&
        now >= entry.attemptedAt &&
        ((!verificationExpired && !runtimeMissing) || !!entry.error) &&
        now - entry.attemptedAt < (entry.error ? 15 * 60_000 : 6 * 3600_000)
      )
        continue;
      selected.set(keyOf(item), item);
    }
  }
  return [...selected.values()]
    .sort((a, b) => (saved.get(keyOf(a))?.attemptedAt ?? 0) - (saved.get(keyOf(b))?.attemptedAt ?? 0))
    .slice(0, 8);
}
export async function refreshTencentIdentity(
  database: AppDatabase,
  candidates: InventoryCandidate[],
  provider: TencentIdentityProvider,
  now: () => number,
  signal: AbortSignal,
  publish: (write: () => void) => unknown,
) {
  for (const item of candidates) {
    if (signal.aborted) return;
    const entry: Cached = { revision: 1, identity: identityOf(item), attemptedAt: now() };
    try {
      const bound = AbortSignal.any([signal, AbortSignal.timeout(35_000)]);
      entry.evidence = await cancellable(provider(item, bound), bound);
      entry.fetchedAt = now();
    } catch (error) {
      if (signal.aborted) return;
      entry.error = error instanceof Error ? error.message.slice(0, 160) : "分季证据读取失败";
    }
    if (signal.aborted) return;
    publish(() => {
      if (signal.aborted) return;
      database.run(
        sql`INSERT INTO tencent_anime_identity_cache(key,payload_json) VALUES (${keyOf(item)},${JSON.stringify(entry)}) ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json`,
      );
    });
  }
}
async function cancellable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let cancel = () => {};
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([pending, aborted]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
