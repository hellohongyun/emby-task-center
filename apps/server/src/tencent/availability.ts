import type {
  TencentAnimeAvailability,
  TencentAnimeMatch,
  TencentAnimeSettings,
} from "@emby-task-center/contracts/tencent-anime";
import type { StoredWork } from "./store";
import { tencentDetailFreshnessMs } from "./sync-policy";
import type { InventoryCandidate } from "./match";
import { tencentMovieAvailability } from "./movie-match";
import { hasCurrentTencentInventoryRead, hasFreshTencentInventory, tencentLocalEpisodes } from "./live-inventory";
import { logicalEpisodeCoverage } from "./logical-availability";
import { tencentDirectoryYearStale, tencentEpisodeSeenAt } from "./directory-scope";

export function tencentAvailability(
  work: StoredWork,
  match: TencentAnimeMatch,
  inventory: InventoryCandidate[],
  inventoryReady: boolean,
  settings: TencentAnimeSettings,
  now: number,
  inventoryIssue?: string,
  movies: InventoryCandidate[] = [],
  movieInventoryReady = false,
): TencentAnimeAvailability {
  const result: TencentAnimeAvailability = {
    status: "unknown",
    missingEpisodes: [],
    waitingEpisodes: [],
    localEpisodeNumbers: [],
    reason: null,
  };
  if (match.mode === "ignored") return { ...result, status: "ignored" };
  if (work.detailError) return { ...result, reason: work.detailError };
  if (tencentDirectoryYearStale(work.details, now))
    return { ...result, reason: "正在切换当前播出年度，旧年度目录不用于判断今年缺期" };
  const fetchedAt = Date.parse(work.detailFetchedAt ?? "");
  if (!Number.isFinite(fetchedAt) || fetchedAt > now || now - fetchedAt > tencentDetailFreshnessMs(work, settings))
    return { ...result, reason: "腾讯资料尚未同步或已经过期" };
  if (work.details.releaseState === "upcoming") return { ...result, status: "upcoming" };
  if (match.targetType === "movie")
    return tencentMovieAvailability(
      work,
      match,
      movies,
      now,
      inventoryIssue,
      movieInventoryReady,
      settings.graceMinutes,
    );
  if (work.details.feature && work.details.episodesComplete && !work.details.episodes.length)
    return { ...result, status: "needs_review", reason: "来源已确认单一正片，正在自动核验影片类型与库存身份" };
  if (!work.details.episodesComplete || work.details.releaseState !== "released" || !work.details.episodes.length)
    return { ...result, reason: "尚未确认完整的已上线正片目录" };
  if (inventoryIssue) return { ...result, reason: inventoryIssue };
  const relatedIds =
    match.sources?.map((source) => source.libraryItemId) ??
    match.segments?.map((segment) => segment.libraryItemId) ??
    (match.libraryItemId ? [match.libraryItemId] : match.candidates.map((item) => item.libraryItemId));
  const stale = inventory.find((item) => relatedIds.includes(item.libraryItemId) && item.freshnessIssue);
  if (stale && !match.sources?.length) return { ...result, reason: stale.freshnessIssue! };
  if (match.state === "ambiguous" || match.state === "unavailable")
    return { ...result, status: "needs_review", reason: match.reason };
  const candidate = inventory.find((item) => item.libraryItemId === match.libraryItemId);
  if (!candidate?.valid && !inventoryReady) return { ...result, reason: "Emby 媒体库尚未完成有效扫描，暂不判断缺失" };
  const selected = inventory.filter((item) => relatedIds.includes(item.libraryItemId));
  if (match.seasonMissing && selected.some((item) => !hasFreshTencentInventory(item, now)))
    return { ...result, reason: "正在自动复核 Emby 的完整分季库存，尚不判断新季缺失" };
  const local = new Set(
    selected
      .filter((item) => item.valid)
      .flatMap((item) => tencentLocalEpisodes(item, now))
      .filter((episode) => episode.season === match.season && episode.number != null)
      .map((episode) => episode.number! - match.episodeOffset),
  );
  if (match.segments?.length) {
    local.clear();
    for (const segment of match.segments) {
      const item = inventory.find((entry) => entry.libraryItemId === segment.libraryItemId);
      if (!segment.available || !item?.valid)
        return { ...result, status: "needs_review", reason: "部分区间的库存或分季不可用" };
      for (const episode of tencentLocalEpisodes(item, now)) {
        if (episode.season !== segment.season || episode.number == null) continue;
        const number = episode.number - segment.episodeOffset;
        if (number >= segment.sourceStart && (segment.sourceEnd == null || number <= segment.sourceEnd))
          local.add(number);
      }
    }
    const uncovered = work.details.episodes.some(
      (episode) =>
        !match.segments!.some(
          (segment) =>
            episode.number >= segment.sourceStart && (segment.sourceEnd == null || episode.number <= segment.sourceEnd),
        ),
    );
    if (uncovered)
      return { ...result, status: "needs_review", reason: "已上线正片存在未覆盖的区间，正在自动核验季集关系" };
  }
  if (match.episodeCoverage) {
    local.clear();
    for (const episode of work.details.episodes)
      if (match.episodeCoverage.some((entry) => entry.sourceId === episode.id && entry.state === "present"))
        local.add(episode.number);
  }
  result.localEpisodeNumbers = [...local].filter((n) => n > 0).sort((a, b) => a - b);
  const scopedEpisodes = match.segments?.length
    ? work.details.episodes
    : work.details.episodes.filter((episode) => episode.number + match.episodeOffset > 0);
  if (!scopedEpisodes.length) return { ...result, reason: "当前上线目录没有可映射到所选分季的集数，请核实集数偏移" };
  for (const episode of scopedEpisodes) {
    const coverage = logicalEpisodeCoverage(episode, match, selected, local.has(episode.number), now);
    if (coverage === "unknown") {
      (result.pendingEpisodes ??= []).push(episode);
      local.delete(episode.number);
      continue;
    }
    if (coverage === "present") {
      local.add(episode.number);
      continue;
    }
    local.delete(episode.number);
    const seen = tencentEpisodeSeenAt(work, episode);
    const published = episode.availableAt ? Date.parse(episode.availableAt) : NaN;
    if (!Number.isFinite(seen) || seen > now || (episode.availableAt != null && !Number.isFinite(published))) {
      (result.pendingEpisodes ??= []).push(episode);
      result.reason = "部分剧集的首次发现或上线时间尚未核实，其他已确认结果继续显示";
      continue;
    }
    if (Number.isFinite(published) && published > now)
      return {
        ...result,
        status: "unknown",
        missingEpisodes: [],
        waitingEpisodes: [],
        reason: "腾讯目录包含尚未上线的集数，需要核实",
      };
    // Detect new releases from first successful observation even if the source has no timestamp.
    const start = Number.isFinite(published) ? Math.max(seen, published) : seen;
    const missingParts = match.episodeCoverage?.find((entry) => entry.sourceId === episode.id)?.missingParts;
    const displayed = missingParts?.length
      ? {
          ...episode,
          label: `${episode.label ?? `第${episode.period?.issue ?? episode.number}期`}（缺${missingParts.join("、")}篇）`,
        }
      : episode;
    (now - start < settings.graceMinutes * 60_000 ? result.waitingEpisodes : result.missingEpisodes).push(displayed);
  }
  result.localEpisodeNumbers = [...local].filter((number) => number > 0).sort((a, b) => a - b);
  if (
    (result.missingEpisodes.length || result.waitingEpisodes.length) &&
    selected.some((item) => item.identityInventoryComplete === false && hasCurrentTencentInventoryRead(item, now))
  )
    return {
      ...result,
      status: "unknown",
      missingEpisodes: [],
      waitingEpisodes: [],
      reason: "Emby 分集库存仍有季号或完整性尚未核实，暂不判断缺失",
    };
  if (
    (result.missingEpisodes.length || result.waitingEpisodes.length) &&
    selected.some((item) => !item.valid || item.freshnessIssue)
  )
    return {
      ...result,
      status: "unknown",
      missingEpisodes: [],
      waitingEpisodes: [],
      reason: "部分同作品库存尚未完成有效扫描，正在等待自动复核",
    };
  if (result.missingEpisodes.length)
    result.status =
      match.state === "unmatched"
        ? "missing_title"
        : match.seasonMissing && local.size === 0
          ? "missing_season"
          : "missing_episodes";
  else
    result.status = result.waitingEpisodes.length
      ? "waiting"
      : result.pendingEpisodes?.length
        ? "unknown"
        : "available";
  if (result.pendingEpisodes?.length) result.reason ??= "部分分片或剪辑版本正在自动核验，其他已确认结果继续显示";
  return result;
}
