import type { AppDatabase } from "@emby-task-center/database/client";
import { tencentBoardLabels } from "@emby-task-center/contracts/tencent-anime";
import {
  tencentSystemLibraryDefinitions,
  type TencentSystemLibrarySummary,
  type TencentSystemMarketSummary,
} from "@emby-task-center/contracts/tencent-system-library";
import type { VirtualLibrary } from "@emby-task-center/contracts/virtual-library";
import { tencentSystemLibraries, readTencentSystemStates, type TencentSystemStateRow } from "./store";
import { syncStateFromFacts } from "./types";

export interface TencentSystemLibraryEntry {
  library: VirtualLibrary;
  state?: TencentSystemStateRow;
  summary: TencentSystemLibrarySummary;
}

function emptySummary(key: TencentSystemLibrarySummary["key"]): TencentSystemLibrarySummary {
  const definition = tencentSystemLibraryDefinitions.find((entry) => entry.key === key)!;
  return {
    key,
    board: definition.board,
    boardLabel: tencentBoardLabels[definition.board],
    syncState: "pending",
    lastSuccessAt: null,
    lastAttemptAt: null,
    error: null,
    workCount: 0,
    playerEntryCount: 0,
    categories: [],
    builtAt: null,
  };
}

export function summaryOf(
  state: TencentSystemStateRow | undefined,
  now: number,
  fallbackKey: TencentSystemLibrarySummary["key"],
): TencentSystemLibrarySummary {
  if (!state) return emptySummary(fallbackKey);
  const facts = state.state;
  return {
    key: facts.key,
    board: facts.board,
    boardLabel: tencentBoardLabels[facts.board],
    syncState: syncStateFromFacts(facts, now),
    lastSuccessAt: facts.lastSuccessAt,
    lastAttemptAt: facts.lastAttemptAt,
    error: facts.error,
    workCount: facts.workCount,
    playerEntryCount: facts.playerEntryCount,
    categories: facts.categories,
    builtAt: state.builtAt,
  };
}

/** 市场与后台共用的系统库概览读取；只读本地快照，不触发腾讯采集或智能匹配。 */
export function tencentSystemLibraryCatalog(database: AppDatabase, now = Date.now()): TencentSystemLibraryEntry[] {
  const states = readTencentSystemStates(database);
  const libraries = tencentSystemLibraries(database);
  const entries: TencentSystemLibraryEntry[] = [];
  for (const definition of tencentSystemLibraryDefinitions) {
    const library = libraries.find((entry) => entry.sourceKey === definition.key);
    if (!library) continue;
    const state = states.get(library.id);
    entries.push({
      library,
      ...(state ? { state } : {}),
      summary: summaryOf(state, now, definition.key),
    });
  }
  return entries;
}

export function tencentSystemMarketSummary(
  database: AppDatabase,
  now = Date.now(),
): Map<string, TencentSystemMarketSummary> {
  return new Map(
    tencentSystemLibraryCatalog(database, now).map((entry) => [
      entry.library.id,
      {
        key: entry.summary.key,
        board: entry.summary.board,
        boardLabel: entry.summary.boardLabel,
        syncState: entry.summary.syncState,
        lastSuccessAt: entry.summary.lastSuccessAt,
        workCount: entry.summary.workCount,
      },
    ]),
  );
}
