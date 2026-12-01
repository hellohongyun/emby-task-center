import type { TencentAnimeMatch, TencentEpisode } from "@emby-task-center/contracts/tencent-anime";
import type { InventoryCandidate } from "./match";
import type { StoredWork } from "./store";
import { parseSmartTitle, smartEntityKeys, smartVersionConflict } from "./smart-match-title";
import { smartWorkOf } from "./identity-cache";
import { hasFreshTencentInventory } from "./live-inventory";
import { readPeriodFacts, periodCoverage } from "./period-facts";

export const usesTencentPeriods = (work: StoredWork) =>
  work.details.category === "variety" && work.details.episodes.some((episode) => episode.period);
function scopeOf(work: StoredWork, item: InventoryCandidate) {
  const expected = parseSmartTitle(work.details.title).season;
  const target = parseSmartTitle(item.title).season;
  if (expected != null && target === expected && item.seasons.length === 1)
    return { season: item.seasons[0], known: true };
  if (expected != null && item.seasons.includes(expected)) return { season: expected, known: true };
  if (work.details.episodes.every((episode) => episode.period?.date)) return { season: null, known: true };
  const year = work.details.directoryScope?.year ?? work.details.year;
  const byYear =
    item.seasonDetails?.filter(
      (season) => (season.premiereYear ?? Number(season.premiereDate?.slice(0, 4))) === year,
    ) ?? [];
  if (year != null && byYear.length === 1) return { season: byYear[0].season, known: true };
  if (expected != null && item.seasons.every((season) => season < 100)) return { season: expected, known: true };
  if (year != null && item.seasons.length > 0 && item.seasons.every((season) => season >= 1900 && season <= 2200))
    return { season: year, known: true };
  if (item.seasons.length === 1 && item.year === year && year != null) return { season: item.seasons[0], known: true };
  return { season: null, known: false };
}
/** Period identities, rather than arithmetic offsets, associate dated/parted variety releases. */
export function matchTencentPeriods(
  work: StoredWork,
  candidates: InventoryCandidate[],
  now: number,
  forcedSeason?: number,
): TencentAnimeMatch {
  const base: TencentAnimeMatch = {
    mode: work.binding.mode,
    targetType: "series",
    state: "ambiguous",
    libraryItemId: null,
    embyItemId: null,
    title: null,
    season: null,
    episodeOffset: 0,
    evidence: [],
    candidates: [],
    reason: "正在自动核实 Emby 正片期数与日期",
    method: "period_identity",
    confidence: "medium",
  };
  const source = smartWorkOf(work);
  const compatible = candidates.filter((item) => {
    const expected = parseSmartTitle(work.details.title).season;
    const target = parseSmartTitle(item.title).season;
    const scope = forcedSeason != null ? { season: forcedSeason } : scopeOf(work, item);
    const metadata = item.seasonDetails?.find((season) => season.season === scope.season);
    const year = work.details.directoryScope?.year ?? work.details.year;
    const targetYear =
      (metadata?.premiereYear ?? Number(metadata?.premiereDate?.slice(0, 4))) ||
      (target === expected && target != null && item.seasons.length === 1 ? item.year : null);
    const yearConflict = expected != null && year != null && targetYear != null && Math.abs(year - targetYear) > 1;
    return (
      !smartVersionConflict(source, item) &&
      (!source.tmdbId || !item.tmdbId || source.tmdbId === item.tmdbId) &&
      !(expected != null && target != null && expected !== target) &&
      !yearConflict
    );
  });
  if (!candidates.length) return { ...base, state: "unmatched", reason: "启用库存中没有同名或可靠别名节目候选" };
  const selections = compatible
    .map((item) => {
      const scope = forcedSeason != null ? { season: forcedSeason, known: true } : scopeOf(work, item);
      const rows = readPeriodFacts(item).filter((row) => scope.season == null || row.season === scope.season);
      const coverage = work.details.episodes.map((episode) => ({
        episode,
        ...periodCoverage(episode, rows, scope.known),
      }));
      const anchors = coverage.filter((result) => result.state === "present").length;
      const direct =
        smartEntityKeys(source).some((key) => smartEntityKeys(item).includes(key)) ||
        (!!source.tmdbId && source.tmdbId === item.tmdbId);
      return { item, scope, coverage, proof: (direct && scope.known) || anchors >= 2 };
    })
    .filter((entry) => entry.proof);
  if (!selections.length) return base;
  const first = selections[0];
  if (
    selections.length > 1 &&
    (!first.item.tmdbId ||
      selections.some((entry) => entry.item.tmdbId !== first.item.tmdbId || entry.item.year !== first.item.year))
  )
    return { ...base, reason: "同名节目存在多种可靠身份，正在继续核实期数与版本" };
  const primary = [...selections].sort(
    (a, b) => Number(b.item.valid) - Number(a.item.valid) || a.item.libraryItemId - b.item.libraryItemId,
  )[0];
  const allFresh = selections.every((entry) => entry.item.valid && hasFreshTencentInventory(entry.item, now));
  const episodeLinks: NonNullable<TencentAnimeMatch["episodeLinks"]> = [];
  const episodeCoverage = work.details.episodes.map((episode: TencentEpisode) => {
    const results = selections.map((entry) => ({
      entry,
      result: entry.coverage.find((result) => result.episode.id === episode.id)!,
    }));
    const present = results.filter(
      ({ entry, result }) =>
        entry.item.valid && hasFreshTencentInventory(entry.item, now) && result.state === "present",
    );
    const parts = results
      .filter(({ entry }) => entry.item.valid && hasFreshTencentInventory(entry.item, now))
      .flatMap(({ entry, result }) => result.rows.filter((row) => row.half).map((row) => ({ entry, row })));
    const missingParts = episode.parts
      ?.filter((part) => !parts.some(({ row }) => row.half === part.label))
      .map((part) => part.label);
    const unionPresent = !!episode.parts?.length && missingParts?.length === 0;
    const links = present.length
      ? present.flatMap(({ entry, result }) => result.rows.map((row) => ({ entry, row })))
      : unionPresent
        ? parts
        : [];
    for (const { entry, row } of links)
      episodeLinks.push({
        sourceId: episode.id,
        libraryItemId: entry.item.libraryItemId,
        season: row.season,
        number: row.number,
      });
    const state =
      present.length || unionPresent
        ? "present"
        : allFresh && results.every(({ result }) => result.state === "absent")
          ? "absent"
          : "unknown";
    return {
      sourceId: episode.id,
      state: state as "present" | "absent" | "unknown",
      ...(state === "absent" && parts.length && missingParts?.length ? { missingParts } : {}),
      ...(state === "unknown" ? { reason: "当前期次的完整视频、日期或分片仍在自动核验" } : {}),
    };
  });
  return {
    ...base,
    state: primary.item.valid ? "matched" : "unavailable",
    libraryItemId: primary.item.libraryItemId,
    embyItemId: primary.item.embyItemId,
    title: primary.item.title,
    season: primary.scope.season,
    seasonMissing: primary.scope.season != null && !primary.item.seasons.includes(primary.scope.season),
    confidence: "high",
    reason: null,
    episodeCoverage,
    episodeLinks,
    evidence: [
      "节目身份与分季范围已核实，按实际播出日期或明确第N期比较正片",
      "上下期逐一核对明确标签，已有时长须相容，不用文件条数代替期数",
    ],
    sources:
      selections.length > 1
        ? selections.map(({ item }) => ({
            libraryItemId: item.libraryItemId,
            rootId: item.rootId,
            embyItemId: item.embyItemId,
            title: item.title,
            rootName: item.rootName,
          }))
        : undefined,
  };
}
