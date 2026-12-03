import { createHash } from "node:crypto";
import { and, eq, max, sql } from "drizzle-orm";
import type {
  FollowEpisodeQuery,
  FollowLibrary,
  FollowMappingInput,
  FollowMatchInput,
} from "@emby-task-center/contracts/follow";
import type { VirtualLibrary } from "@emby-task-center/contracts/virtual-library";
import type { AppDatabase } from "@emby-task-center/database/client";
import { mediaRoots, virtualLibraryFollow } from "@emby-task-center/database/schema";
import { createVirtualLibraryStore } from "../virtual-libraries/store";
import { readOverrides, readOverview, readWorks, visibleWorks, type FollowOverrides, type FollowRow } from "./snapshot";
import { pageFollowEpisodes } from "./episode-reader";
import { executeFollowCheck, type FollowInspection } from "./recheck-plan";

export class FollowError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const followAnalysisVersion = 6;

export function createFollowService(options: {
  database: AppDatabase;
  inspect: FollowInspection;
  connectionScope: () => string;
  now?: () => Date;
  pollMs?: number;
  refreshMs?: number;
  retryMs?: number;
  reportFailure?: () => void;
}) {
  const { database } = options;
  const store = createVirtualLibraryStore(database);
  const now = options.now ?? (() => new Date());
  const refreshMs = options.refreshMs ?? 6 * 60 * 60 * 1000;
  const retryMs = options.retryMs ?? 15 * 60 * 1000;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  let running: Promise<void> | undefined;
  let active: { id: string; controller: AbortController } | undefined;
  const priority = new Map<string, boolean>();

  const get = (id: string) =>
    database.select().from(virtualLibraryFollow).where(eq(virtualLibraryFollow.libraryId, id)).get();

  function ownLibrary(id: string): VirtualLibrary {
    const library = store.get(id);
    if (!library) throw new FollowError(404, "virtual_library_not_found", "虚拟库不存在。");
    return library;
  }

  function enabledRow(id: string): FollowRow {
    ownLibrary(id);
    const row = get(id);
    if (!row?.enabled) throw new FollowError(409, "follow_disabled", "请先为虚拟库开启追更。");
    return row;
  }

  function inputs(id: string) {
    const items = store.listItems(id);
    const scope = options.connectionScope();
    const scannedAt = database
      .select({ at: max(mediaRoots.lastScannedAt) })
      .from(mediaRoots)
      .get()?.at;
    const key = hash([
      followAnalysisVersion,
      scope,
      scannedAt,
      items.map(({ itemId, tmdbId, type }) => [itemId, tmdbId, type]),
    ]);
    return { items, scope, key };
  }

  function enabledLibraries() {
    const enabled = database.select().from(virtualLibraryFollow).where(eq(virtualLibraryFollow.enabled, true)).all();
    if (!enabled.length) return [];
    const rows = new Map(enabled.map((row) => [row.libraryId, row]));
    return store.list().flatMap((library) => {
      const row = rows.get(library.id);
      return row ? [{ library, row }] : [];
    });
  }

  function list(): FollowLibrary[] {
    const scope = options.connectionScope();
    return enabledLibraries().map(({ library, row }) => {
      const { id, name, posterImageTag } = library;
      const visibleItems = new Set(store.listItems(id).map(({ itemId }) => itemId));
      const checking = active?.id === id;
      const state = checking
        ? "checking"
        : priority.has(id) || !row.nextCheckAt
          ? "queued"
          : row.error
            ? "error"
            : "ready";
      return {
        id,
        name,
        posterImageTag,
        state,
        checkedAt: row.resultScope === scope ? row.checkedAt : null,
        error: row.error,
        ...readOverview(row, scope, visibleItems),
      };
    });
  }

  function getEpisodeDetails(id: string, query: FollowEpisodeQuery) {
    const row = enabledRow(id);
    const items = new Set(store.listItems(id).map(({ itemId }) => itemId));
    const work = visibleWorks(row, options.connectionScope(), items).find(({ key }) => key === query.work);
    if (!work) throw new FollowError(404, "follow_work_not_found", "当前追更结果中没有这部作品。");
    return { ...pageFollowEpisodes(work, query), checkedAt: row.checkedAt };
  }

  function isEnabled(id: string) {
    ownLibrary(id);
    return get(id)?.enabled ?? false;
  }

  function schedule(id: string, invalidate = false, forceCatalog = false) {
    priority.set(id, forceCatalog || priority.get(id) === true);
    if (invalidate && active?.id === id) active.controller.abort();
    kick();
  }

  function toggle(id: string, enabled: boolean) {
    ownLibrary(id);
    const row = get(id);
    if ((row?.enabled ?? false) === enabled) return;
    database
      .insert(virtualLibraryFollow)
      .values({ libraryId: id, enabled })
      .onConflictDoUpdate({
        target: virtualLibraryFollow.libraryId,
        set: { enabled, revision: sql`${virtualLibraryFollow.revision} + 1`, nextCheckAt: null, error: null },
      })
      .run();
    if (enabled) schedule(id, true);
    else {
      priority.delete(id);
      if (active?.id === id) active.controller.abort();
    }
  }

  function updateOverrides(row: FollowRow, overrides: FollowOverrides) {
    database
      .update(virtualLibraryFollow)
      .set({ overrides: JSON.stringify(overrides), revision: row.revision + 1, nextCheckAt: null, error: null })
      .where(eq(virtualLibraryFollow.libraryId, row.libraryId))
      .run();
    schedule(row.libraryId, true);
  }

  function setMatch(id: string, body: FollowMatchInput) {
    const row = enabledRow(id);
    if (!store.listItems(id).some(({ itemId }) => itemId === body.itemId))
      throw new FollowError(404, "follow_item_not_found", "作品已移出该虚拟库。");
    const overrides = readOverrides(row, options.connectionScope());
    if (body.tmdbId == null) delete overrides.identity[body.itemId];
    else overrides.identity = { ...overrides.identity, [body.itemId]: body.tmdbId };
    updateOverrides(row, overrides);
  }

  function setMapping(id: string, body: FollowMappingInput) {
    const row = enabledRow(id);
    if (!store.listItems(id).some(({ itemId }) => itemId === body.itemId))
      throw new FollowError(404, "follow_item_not_found", "作品已移出该虚拟库。");
    const overrides = readOverrides(row, options.connectionScope());
    const key = `${body.itemId}:${body.localSeason}`;
    if (body.tmdbSeason === null) delete overrides.seasons[key];
    else {
      const work =
        row.resultScope === options.connectionScope()
          ? readWorks(row).find((work) =>
              work.mappings.some((entry) => entry.itemId === body.itemId && entry.localSeason === body.localSeason),
            )
          : undefined;
      if (!work?.tmdbId || !work.seasons.some((season) => season.seasonNumber === body.tmdbSeason))
        throw new FollowError(400, "follow_invalid_season", "请选择当前作品的有效 TMDB 季。");
      overrides.seasons[key] = { tmdbId: work.tmdbId, seasonNumber: body.tmdbSeason };
    }
    updateOverrides(row, overrides);
  }

  function refresh(id: string) {
    enabledRow(id);
    if (active?.id !== id) schedule(id, false, true);
  }

  function recheck() {
    for (const { library } of enabledLibraries()) schedule(library.id, true);
  }

  async function check(row: FollowRow, input: ReturnType<typeof inputs>) {
    const id = row.libraryId;
    const controller = new AbortController();
    const signal = controller.signal;
    active = { id, controller };
    const requested = priority.get(id);
    priority.delete(id);
    let fields: Awaited<ReturnType<typeof executeFollowCheck>>;
    try {
      fields = await executeFollowCheck({
        row,
        input,
        requested,
        signal,
        now,
        refreshMs,
        retryMs,
        reportFailure: options.reportFailure,
        inspect: options.inspect,
      });
    } finally {
      active = undefined;
    }
    if (stopped || signal.aborted || !store.get(id) || inputs(id).key !== input.key) return;
    database
      .update(virtualLibraryFollow)
      .set(fields)
      .where(
        and(
          eq(virtualLibraryFollow.libraryId, id),
          eq(virtualLibraryFollow.revision, row.revision),
          eq(virtualLibraryFollow.enabled, true),
        ),
      )
      .run();
  }

  async function drain() {
    while (!stopped) {
      const enabled = enabledLibraries();
      for (const id of priority.keys()) if (!enabled.some(({ library }) => library.id === id)) priority.delete(id);
      const candidates = enabled.map(({ row }) => ({ row, input: inputs(row.libraryId) }));
      const next =
        candidates.find(({ row }) => priority.has(row.libraryId)) ??
        candidates.find(
          ({ row, input }) =>
            !row.nextCheckAt || row.nextCheckAt <= now().toISOString() || row.inventoryKey !== input.key,
        );
      if (!next) return;
      await check(next.row, next.input);
    }
  }

  function kick() {
    if (stopped || running) return;
    running = Promise.resolve()
      .then(drain)
      .catch(() => options.reportFailure?.())
      .finally(() => {
        running = undefined;
      });
  }

  function start() {
    if (timer || stopped) return;
    timer = setInterval(kick, options.pollMs ?? 30_000).unref();
    kick();
  }
  function stop() {
    stopped = true;
    clearInterval(timer);
    active?.controller.abort();
  }

  return {
    list,
    getEpisodeDetails,
    isEnabled,
    toggle,
    refresh,
    recheck,
    setMatch,
    setMapping,
    start,
    stop,
    idle: () => running,
  };
}

export type FollowService = ReturnType<typeof createFollowService>;
