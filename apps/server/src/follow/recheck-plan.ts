import type { FollowWork } from "@emby-task-center/contracts/follow";
import type { VirtualLibraryItem } from "@emby-task-center/contracts/virtual-library";
import { dateOnly } from "./season-evidence";
import {
  publishSnapshot,
  readOverrides,
  readSnapshot,
  type FollowInspectionResult,
  type FollowOverrides,
  type FollowRow,
} from "./snapshot";

export type FollowInspection = (query: {
  items: VirtualLibraryItem[];
  overrides: FollowOverrides;
  now: Date;
  signal: AbortSignal;
  forceCatalog: boolean;
}) => Promise<FollowInspectionResult>;

const dayMs = 24 * 60 * 60_000;

export function planFullFollowCheck(works: readonly FollowWork[], now: Date, refreshMs: number): number {
  const checked = now.valueOf();
  let next = checked + refreshMs;
  for (const work of works) {
    if (work.stale) continue;
    for (const season of work.seasons) {
      const airDate = dateOnly(season.nextEpisode?.airDate ?? season.premiereDate ?? null);
      if (!airDate || (season.nextEpisode == null && season.status !== "upcoming")) continue;
      // A date-only report starts counting as aired on the next calendar day in Shanghai.
      const afterBroadcast = Date.parse(`${airDate}T00:15:00+08:00`) + dayMs;
      if (afterBroadcast > checked) next = Math.min(next, afterBroadcast);
    }
  }
  return next;
}

function intersects(itemIds: readonly string[], selected: ReadonlySet<string>): boolean {
  return itemIds.some((id) => selected.has(id));
}

export function relatedFollowItems(
  works: readonly FollowWork[],
  items: readonly string[],
  allowed: ReadonlySet<string>,
): Set<string> {
  const affected = new Set(items.filter((id) => allowed.has(id)));
  const families = new Set<string>();
  const workKeys = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const work of works) {
      const family = work.family?.key;
      if (!intersects(work.itemIds, affected) && !workKeys.has(work.key) && (family == null || !families.has(family)))
        continue;
      if (!workKeys.has(work.key)) {
        workKeys.add(work.key);
        changed = true;
      }
      if (family != null && !families.has(family)) {
        families.add(family);
        changed = true;
      }
      for (const id of work.itemIds) {
        if (!allowed.has(id) || affected.has(id)) continue;
        affected.add(id);
        changed = true;
      }
    }
  }
  return affected;
}

function sameItems(previous: FollowWork, fresh: FollowWork): boolean {
  const oldIds = new Set(previous.itemIds);
  return oldIds.size === new Set(fresh.itemIds).size && fresh.itemIds.every((id) => oldIds.has(id));
}

/** A changed identity or family needs the full library for reconciliation. */
export function canApplyFollowRetry(
  previous: readonly FollowWork[],
  inspection: FollowInspectionResult | undefined,
  selected: ReadonlySet<string>,
): boolean {
  if (!inspection || inspection.unavailable) return true;
  const byKey = new Map(previous.map((work) => [work.key, work]));
  const failed = relatedFollowItems([...previous, ...inspection.works], inspection.retryItemIds ?? [], selected);
  return (
    inspection.works.every((work) => {
      if (intersects(work.itemIds, failed)) return true;
      const older = byKey.get(work.key);
      return (
        !!older &&
        sameItems(older, work) &&
        older.family?.key === work.family?.key &&
        older.family?.order === work.family?.order
      );
    }) &&
    previous.every(
      (work) =>
        !intersects(work.itemIds, selected) ||
        intersects(work.itemIds, failed) ||
        inspection.works.some((latest) => latest.key === work.key),
    )
  );
}

export function consolidateFollowInspection(
  previous: readonly FollowWork[],
  inspection: FollowInspectionResult | undefined,
  fullMembership: ReadonlySet<string>,
  retrySelection?: ReadonlySet<string>,
): FollowInspectionResult | undefined {
  if ((!inspection || inspection.unavailable) && !retrySelection) return inspection;
  const latest = inspection?.works ?? [];
  const exhausted = !inspection || inspection.unavailable;
  const failedItems = exhausted && retrySelection ? [...retrySelection] : (inspection?.retryItemIds ?? []);
  const affected = relatedFollowItems([...previous, ...latest], failedItems, fullMembership);
  const holding = previous.filter(
    (work) =>
      (work.match === "matched" || exhausted) &&
      work.itemIds.every((id) => fullMembership.has(id)) &&
      intersects(work.itemIds, affected),
  );
  const heldItems = new Set(holding.flatMap(({ itemIds }) => itemIds));
  const heldKeys = new Set(holding.map(({ key }) => key));
  const works = new Map<string, FollowWork>();
  for (const row of previous) {
    if (holding.includes(row)) works.set(row.key, { ...row, stale: true });
    else if (retrySelection && !intersects(row.itemIds, retrySelection)) works.set(row.key, row);
  }
  for (const row of latest) {
    if (!heldKeys.has(row.key) && !intersects(row.itemIds, heldItems)) works.set(row.key, row);
  }
  const order = retrySelection ? new Set([...previous.map(({ key }) => key), ...works.keys()]) : works.keys();
  return {
    ...inspection,
    works: [...order].flatMap((key) => {
      const work = works.get(key);
      return work ? [work] : [];
    }),
    unavailable: false,
    retrySoon: exhausted || inspection?.retrySoon || affected.size > 0,
    retryItemIds: [...affected],
  };
}

async function inspectFollowItems({
  items,
  previous,
  retrySelection,
  inspect,
  signal,
  reportFailure,
}: {
  items: VirtualLibraryItem[];
  previous: readonly FollowWork[];
  retrySelection?: ReadonlySet<string>;
  inspect: (items: VirtualLibraryItem[]) => Promise<FollowInspectionResult>;
  signal: AbortSignal;
  reportFailure?: () => void;
}) {
  let subset = retrySelection;
  let inspection: FollowInspectionResult | undefined;
  try {
    const selected = subset;
    inspection = await inspect(selected ? items.filter(({ itemId }) => selected.has(itemId)) : items);
    if (subset && !canApplyFollowRetry(previous, inspection, subset)) {
      subset = undefined;
      inspection = undefined;
      inspection = await inspect(items);
    }
  } catch {
    if (!signal.aborted) reportFailure?.();
  }
  const currentItems = new Set(items.map(({ itemId }) => itemId));
  return {
    subset,
    inspection: consolidateFollowInspection(previous, inspection, currentItems, subset),
  };
}

export async function executeFollowCheck({
  row,
  input,
  requested,
  signal,
  now,
  refreshMs,
  retryMs,
  inspect,
  reportFailure,
}: {
  row: FollowRow;
  input: { items: VirtualLibraryItem[]; scope: string; key: string };
  requested?: boolean;
  signal: AbortSignal;
  now: () => Date;
  refreshMs: number;
  retryMs: number;
  inspect: FollowInspection;
  reportFailure?: () => void;
}) {
  const currentItems = new Set(input.items.map(({ itemId }) => itemId));
  const previous = row.resultScope === input.scope && row.nextCheckAt ? readSnapshot(row) : null;
  const fullCheckAt = Date.parse(previous?.fullCheckAt ?? "");
  const retryItems =
    requested == null &&
    !row.error &&
    row.inventoryKey === input.key &&
    Array.isArray(previous?.retryItemIds) &&
    previous.retryItemIds.length > 0 &&
    fullCheckAt > now().valueOf()
      ? relatedFollowItems(previous.works, previous.retryItemIds, currentItems)
      : undefined;
  const { inspection, subset } = await inspectFollowItems({
    items: input.items,
    previous: previous?.works ?? [],
    retrySelection: retryItems?.size && retryItems.size < currentItems.size ? retryItems : undefined,
    signal,
    reportFailure,
    inspect: async (items) =>
      items.length
        ? inspect({
            items,
            overrides: readOverrides(row, input.scope),
            now: now(),
            signal,
            forceCatalog: requested === true,
          })
        : { works: [] },
  });
  const checkedAt = now();
  const scheduledFull = planFullFollowCheck(inspection?.works ?? [], checkedAt, refreshMs);
  const nextFull = subset ? Math.min(scheduledFull, fullCheckAt) : scheduledFull;
  if (inspection && !inspection.unavailable) inspection.fullCheckAt = new Date(nextFull).toISOString();
  const { failed, fields } = publishSnapshot(row, input.scope, currentItems, inspection, checkedAt);
  const retryAt = checkedAt.valueOf() + retryMs;
  const nextCheck = failed ? retryAt : inspection?.retrySoon ? Math.min(retryAt, nextFull) : nextFull;
  return { ...fields, inventoryKey: input.key, nextCheckAt: new Date(nextCheck).toISOString() };
}
