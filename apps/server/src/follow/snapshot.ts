import type { FollowChangeSet, FollowWork } from "@emby-task-center/contracts/follow";
import type { virtualLibraryFollow } from "@emby-task-center/database/schema";
import { summarizeFollowChanges } from "./follow-changes";

export type FollowRow = typeof virtualLibraryFollow.$inferSelect;
export type FollowOverrides = {
  scope?: string;
  identity: Record<string, number>;
  seasons: Record<string, { tmdbId: number; seasonNumber: number }>;
};
export type FollowInspectionResult = {
  works: FollowWork[];
  retryItemIds?: string[];
  fullCheckAt?: string;
  retrySoon?: boolean;
  unavailable?: boolean;
  failureReason?: string;
};

interface FollowSnapshot {
  works: FollowWork[];
  retryItemIds?: string[];
  fullCheckAt?: string;
  changes?: FollowChangeSet;
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return (JSON.parse(value) as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

export function readOverrides(row: FollowRow, scope: string): FollowOverrides {
  const empty: FollowOverrides = { scope, identity: {}, seasons: {} };
  const saved = parseJson(row.overrides, empty);
  return saved.scope === scope ? saved : empty;
}

export function readSnapshot(row: FollowRow): FollowSnapshot {
  type SavedWork = FollowWork & { posterUrl?: string | null };
  const saved = parseJson<FollowSnapshot | SavedWork[]>(row.works, []);
  const snapshot = Array.isArray(saved) ? { works: saved } : saved;
  const works = Array.isArray(snapshot.works) ? (snapshot.works as SavedWork[]) : [];
  return { ...snapshot, works: works.map(({ posterUrl: _legacyPoster, ...work }) => work) };
}

export function readWorks(row: FollowRow): FollowWork[] {
  return readSnapshot(row).works;
}

function inCurrentLibrary(work: FollowWork, currentItems: ReadonlySet<string>) {
  return work.itemIds.every((id) => currentItems.has(id));
}

export function visibleWorks(row: FollowRow, scope: string, currentItems: ReadonlySet<string>) {
  if (row.resultScope !== scope) return [];
  return readWorks(row).filter((work) => inCurrentLibrary(work, currentItems));
}

export function readOverview(row: FollowRow, scope: string, currentItems: ReadonlySet<string>) {
  if (row.resultScope !== scope) return { works: [] };
  const snapshot = readSnapshot(row);
  const works = snapshot.works
    .filter((work) => inCurrentLibrary(work, currentItems))
    .map(({ unassignedEpisodes, seasons, ...work }) => ({
      ...work,
      ...(unassignedEpisodes?.length ? { unassignedCount: unassignedEpisodes.length } : {}),
      seasons: seasons.map(({ episodeDetails, ...season }) => ({
        ...season,
        ...(episodeDetails?.length ? { detailCount: episodeDetails.length } : {}),
      })),
    }));
  const keys = new Set(works.map(({ key }) => key));
  const changes = snapshot.changes?.items.filter(({ workKey }) => keys.has(workKey));
  return {
    works,
    ...(changes?.length && snapshot.changes ? { latestChanges: { ...snapshot.changes, items: changes } } : {}),
  };
}

export function publishSnapshot(
  row: FollowRow,
  scope: string,
  currentItems: ReadonlySet<string>,
  inspection: FollowInspectionResult | undefined,
  checkedAt: Date,
) {
  const failed = !inspection || inspection.unavailable === true;
  const previous = row.resultScope === scope ? readSnapshot(row) : undefined;
  const priorWorks = previous?.works.filter((work) => inCurrentLibrary(work, currentItems)) ?? [];
  const keepPrior = failed && row.checkedAt && priorWorks.length > 0;
  const changes =
    !failed && inspection && row.checkedAt
      ? (summarizeFollowChanges(priorWorks, inspection.works, checkedAt) ?? previous?.changes)
      : undefined;
  return {
    failed,
    fields: {
      ...(inspection && !keepPrior
        ? {
            works: JSON.stringify({
              works: inspection.works,
              retryItemIds: inspection.retryItemIds,
              fullCheckAt: inspection.fullCheckAt,
              changes,
            }),
            resultScope: scope,
            checkedAt: failed ? null : checkedAt.toISOString(),
          }
        : {}),
      error: failed ? (inspection?.failureReason ?? "暂时无法完成检查，请查看 Emby 和 TMDB 连接后重试。") : null,
    },
  };
}
