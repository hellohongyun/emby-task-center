import {
  tencentSystemCategoryOrder,
  tencentSystemLibraryBoards,
  type TencentSystemCategoryState,
  type TencentSystemLibraryKey,
  type TencentSystemWork,
} from "@emby-task-center/contracts/tencent-system-library";
import type { TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import { classifyTencentWork, episodeLabel, seasonLabel } from "./work-classification";
import type {
  StoredTencentSystemEntry,
  TencentAnimeWork,
  TencentCategorySnapshot,
  TencentSystemBuiltLibrary,
} from "./types";

const categoryOrder = (category: TencentCategory) => tencentSystemCategoryOrder.indexOf(category);

function entryOf(work: TencentAnimeWork, ranks: TencentSystemWork["ranks"]): StoredTencentSystemEntry {
  const classification = classifyTencentWork(work);
  const availability = work.availability;
  const primary = ranks[0]!;
  const playerItemIds = [
    ...new Set(classification.mappings.filter((mapping) => mapping.playable).map((mapping) => mapping.embyItemId)),
  ];
  const targetSeasons = classification.mappings.flatMap((mapping) => (mapping.season == null ? [] : [mapping.season]));
  const entry: TencentSystemWork = {
    cid: work.id,
    title: work.title,
    year: work.year,
    category: primary.category,
    rank: primary.rank,
    ranks,
    playback: classification.playback,
    playbackReason: classification.reason,
    targetSeason: targetSeasons.length ? Math.min(...targetSeasons) : null,
    seasonLabel: seasonLabel(targetSeasons),
    directoryScopeLabel: work.directoryScope ? work.directoryScope.label || `${work.directoryScope.year} 年度` : null,
    totalEpisodes: work.totalEpisodes,
    releasedEpisodes: work.episodes.length || (work.feature ? 1 : null),
    missingEpisodeCount: availability.missingEpisodes.length,
    waitingEpisodeCount: availability.waitingEpisodes.length,
    pendingEpisodeCount: availability.pendingEpisodes?.length ?? 0,
    missingEpisodeLabels: availability.missingEpisodes.slice(0, 40).map(episodeLabel),
    holdingEpisodeCount: availability.localEpisodeNumbers.length,
    mappings: classification.mappings,
    sourceAvailability: availability.status,
  };
  return { ...entry, playerItemIds };
}

function categoryState(
  snapshot: TencentCategorySnapshot,
  key: TencentSystemLibraryKey,
  works: TencentAnimeWork[],
): TencentSystemCategoryState {
  const board = tencentSystemLibraryBoards[key];
  const status = snapshot.boards.find((entry) => entry.board === board);
  const supported = !status?.unsupported;
  return {
    category: snapshot.category,
    supported,
    lastSuccessAt: supported ? (status?.lastSuccessAt ?? null) : null,
    lastAttemptAt: supported ? (status?.lastAttemptAt ?? null) : null,
    error: supported ? (status?.error ?? null) : null,
    count: supported ? works.length : 0,
  };
}

function stalenessMinutes(snapshots: TencentCategorySnapshot[]): number {
  const interval = Math.max(
    15,
    ...snapshots.map((snapshot) => snapshot.settings.boardIntervalMinutes).filter(Number.isFinite),
  );
  return Math.max(90, interval * 2 + 30);
}

function earliest(values: Array<string | null>): string | null {
  const timestamps = values
    .filter((value): value is string => !!value)
    .map((value) => ({ value, at: Date.parse(value) }))
    .filter((entry) => Number.isFinite(entry.at));
  if (!timestamps.length) return null;
  timestamps.sort((a, b) => a.at - b.at);
  return timestamps[0]!.value;
}

function latest(values: Array<string | null>): string | null {
  const timestamps = values
    .filter((value): value is string => !!value)
    .map((value) => ({ value, at: Date.parse(value) }))
    .filter((entry) => Number.isFinite(entry.at));
  if (!timestamps.length) return null;
  timestamps.sort((a, b) => b.at - a.at);
  return timestamps[0]!.value;
}

/** 只按当前在榜作品构建四个系统库；下榜只移除动态成员，不触碰历史与订阅。 */
export function buildTencentSystemLibraries(
  snapshots: TencentCategorySnapshot[],
  builtAt: string,
  matchRevision = 0,
): TencentSystemBuiltLibrary[] {
  const byKey = new Map<TencentSystemLibraryKey, StoredTencentSystemEntry[]>();
  const stateCategories = new Map<TencentSystemLibraryKey, TencentSystemCategoryState[]>();
  const staleAfterMinutes = stalenessMinutes(snapshots);
  const definitions: Array<{ key: TencentSystemLibraryKey; board: TencentSystemBuiltLibrary["board"] }> = [
    { key: "tencent:hot", board: "hot" },
    { key: "tencent:search", board: "search" },
    { key: "tencent:rising", board: "rising" },
    { key: "tencent:upcoming", board: "upcoming" },
  ];
  for (const { key, board } of definitions) {
    const merged = new Map<string, { work: TencentAnimeWork; ranks: TencentSystemWork["ranks"] }>();
    const categories: TencentSystemCategoryState[] = [];
    for (const snapshot of snapshots) {
      const works = snapshot.items.filter((work) =>
        work.ranks.some(
          (rank) => rank.board === board && (rank.category ?? "anime") === snapshot.category && rank.current === true,
        ),
      );
      categories.push(categoryState(snapshot, key, works));
      for (const work of works) {
        const current = work.ranks.find(
          (rank) => rank.board === board && (rank.category ?? "anime") === snapshot.category && rank.current === true,
        );
        if (!current) continue;
        const group = merged.get(work.id) ?? { work, ranks: [] };
        group.ranks.push({ category: snapshot.category, rank: current.rank });
        merged.set(work.id, group);
      }
    }
    const entries = [...merged.values()]
      .map(({ work, ranks }) => {
        ranks.sort((a, b) => a.rank - b.rank || categoryOrder(a.category) - categoryOrder(b.category));
        return entryOf(work, ranks);
      })
      .sort(
        (a, b) =>
          a.rank - b.rank || categoryOrder(a.category) - categoryOrder(b.category) || a.cid.localeCompare(b.cid),
      );
    byKey.set(key, entries);
    stateCategories.set(key, categories);
  }
  return definitions.map(({ key, board }) => {
    const entries = byKey.get(key)!;
    const categories = stateCategories.get(key)!;
    const expected = categories.filter((category) => category.supported);
    const items: TencentSystemBuiltLibrary["items"] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      for (const itemId of entry.playerItemIds) {
        if (seen.has(itemId)) continue;
        seen.add(itemId);
        const mapping = entry.mappings.find((entryMapping) => entryMapping.embyItemId === itemId);
        items.push({
          itemId,
          name: mapping?.title || entry.title,
          type: mapping?.type ?? "Series",
          year: entry.year,
        });
      }
    }
    const supportedCategories = expected.filter((category) => category.lastAttemptAt || category.lastSuccessAt);
    return {
      key,
      board,
      state: {
        key,
        board,
        categories,
        lastSuccessAt: earliest(expected.map((category) => category.lastSuccessAt)),
        lastAttemptAt: latest(supportedCategories.map((category) => category.lastAttemptAt)),
        workCount: entries.length,
        playerEntryCount: items.length,
        builtAt,
        staleAfterMinutes,
        error: null,
        matchRevision,
      },
      entries,
      items,
    };
  });
}
