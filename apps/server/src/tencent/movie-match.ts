import type { TencentAnimeAvailability, TencentAnimeMatch } from "@emby-task-center/contracts/tencent-anime";
import type { StoredWork } from "./store";
import type { InventoryCandidate } from "./match";

export function matchTencentMovie(work: StoredWork, inventory: InventoryCandidate[]): TencentAnimeMatch {
  const binding = work.binding;
  const scoped = inventory.filter((item) => binding.rootId == null || item.rootId === binding.rootId);
  const candidates = scoped.filter((item) =>
    binding.embyItemId ? item.embyItemId === binding.embyItemId : item.libraryItemId === binding.libraryItemId,
  );
  const item = candidates.length === 1 ? candidates[0] : undefined;
  return {
    mode: "manual",
    targetType: "movie",
    state: item ? "matched" : "unavailable",
    libraryItemId: item?.libraryItemId ?? binding.libraryItemId ?? null,
    embyItemId: item?.embyItemId ?? binding.embyItemId ?? null,
    title: item?.title ?? binding.title ?? null,
    season: null,
    episodeOffset: 0,
    candidates: [],
    reason: item ? null : "绑定的 Emby 电影已不可用，请检查媒体库或重新关联",
  };
}

export function tencentMovieAvailability(
  work: StoredWork,
  match: TencentAnimeMatch,
  inventory: InventoryCandidate[],
  now: number,
  issue?: string,
  inventoryReady = false,
  graceMinutes = 30,
): TencentAnimeAvailability {
  const result: TencentAnimeAvailability = {
    status: "unknown",
    missingEpisodes: [],
    waitingEpisodes: [],
    localEpisodeNumbers: [],
    reason: null,
  };
  const feature =
    work.details.feature ??
    (work.details.totalEpisodes === 1 && work.details.episodes.length === 1 && work.details.episodes[0].number === 1
      ? work.details.episodes[0]
      : undefined);
  if (issue) return { ...result, reason: issue };
  if (!work.details.episodesComplete || work.details.releaseState !== "released" || !feature)
    return { ...result, reason: "尚未确认腾讯已上线的单一电影正片" };
  if (
    feature.availableAt &&
    (!Number.isFinite(Date.parse(feature.availableAt)) || Date.parse(feature.availableAt) > now)
  )
    return { ...result, reason: "腾讯电影正片上线时间尚未确认" };
  const candidate = inventory.find((item) => item.libraryItemId === match.libraryItemId);
  if (candidate?.freshnessIssue) return { ...result, reason: candidate.freshnessIssue };
  if (match.mode === "auto" && match.state === "unmatched") {
    if (!inventoryReady) return { ...result, reason: "Emby 全部启用库尚未完成有效扫描，暂不判断电影缺失" };
    const firstSeen = Date.parse(work.featureFirstSeenAt ?? work.detailFetchedAt ?? "");
    const published = feature.availableAt ? Date.parse(feature.availableAt) : firstSeen;
    if (!Number.isFinite(firstSeen)) return { ...result, reason: "腾讯电影正片首次确认时间尚未确定" };
    return {
      ...result,
      status: now - Math.max(firstSeen, published) < graceMinutes * 60_000 ? "waiting" : "missing_title",
    };
  }
  if (match.state !== "matched" || !candidate) return { ...result, status: "needs_review", reason: match.reason };
  if (!candidate.valid) return { ...result, reason: "Emby 电影库存尚未完成有效扫描" };
  return { ...result, status: "available", localEpisodeNumbers: [1] };
}
