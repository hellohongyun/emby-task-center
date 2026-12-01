import type { TencentEpisode } from "@emby-task-center/contracts/tencent-anime";
import type { TencentSystemMapping, TencentSystemPlayback } from "@emby-task-center/contracts/tencent-system-library";
import type { TencentAnimeWork } from "./types";

export interface Classification {
  playback: TencentSystemPlayback;
  reason: string | null;
  mappings: TencentSystemMapping[];
}

interface MappingTarget {
  embyItemId: string;
  type: "Movie" | "Series";
  title: string;
  season: number | null;
  seasonLabel: string | null;
}

export function episodeLabel(episode: TencentEpisode): string {
  if (episode.label) return episode.label;
  if (episode.period?.issue != null) return `第${episode.period.issue}期`;
  if (episode.period?.date) return episode.period.date;
  return `第${episode.number}集`;
}

export function seasonLabel(seasons: readonly number[]): string | null {
  const values = [...new Set(seasons)].filter((season) => season > 0).sort((a, b) => a - b);
  if (!values.length) return null;
  return values.length === 1 ? `第 ${values[0]} 季` : `第 ${values.join("、")} 季`;
}

/** 播放器目标只来自已持久化的可靠匹配；不从标题或候选列表重新选择条目。 */
function mappingTargets(work: TencentAnimeWork): MappingTarget[] {
  const match = work.match;
  if (match.mode === "ignored" || match.state !== "matched") return [];
  if (match.targetType === "movie") {
    return match.embyItemId
      ? [
          {
            embyItemId: match.embyItemId,
            type: "Movie",
            title: match.title ?? work.title,
            season: null,
            seasonLabel: null,
          },
        ]
      : [];
  }
  const segments = (match.segments ?? []).filter((segment) => !!segment.embyItemId);
  if (segments.length) {
    const groups = new Map<string, { seasons: number[]; title: string | null }>();
    for (const segment of segments) {
      const group = groups.get(segment.embyItemId!) ?? { seasons: [], title: null };
      group.seasons.push(segment.season);
      group.title ??= segment.title ?? null;
      groups.set(segment.embyItemId!, group);
    }
    return [...groups].map(([embyItemId, group]) => ({
      embyItemId,
      type: "Series" as const,
      title: group.title ?? match.title ?? work.title,
      season: Math.min(...group.seasons),
      seasonLabel: seasonLabel(group.seasons),
    }));
  }
  return match.embyItemId
    ? [
        {
          embyItemId: match.embyItemId,
          type: "Series",
          title: match.title ?? work.title,
          season: match.season,
          seasonLabel: match.season == null ? null : `第 ${match.season} 季`,
        },
      ]
    : [];
}

function partialReason(work: TencentAnimeWork): string {
  const availability = work.availability;
  const unit = work.category === "variety" ? "期" : "集";
  const holding = availability.localEpisodeNumbers.length;
  const missing = availability.missingEpisodes.length + availability.waitingEpisodes.length;
  return `部分可播放：已确认 ${holding} ${unit}，还有 ${missing} ${unit}待入库`;
}

/**
 * 网页可播放结论与播放器映射：只把「已可靠关联 + 有实际可播放证据」的作品计入播放器成员。
 * 目标季完全没有集数时映射仍保留（供管理员判断），但 playable=false，因此不会产生假的播放器条目。
 */
export function classifyTencentWork(work: TencentAnimeWork): Classification {
  const targets = mappingTargets(work);
  const availability = work.availability;
  const finish = (playback: TencentSystemPlayback, reason: string | null): Classification => {
    if ((playback === "playable" || playback === "partial") && !targets.length)
      return { playback: "pending", reason: "已匹配作品身份，但缺少可用于播放的 Emby 条目", mappings: [] };
    const playable = playback === "playable" || playback === "partial";
    return {
      playback,
      reason,
      mappings: targets.map((target) => ({ ...target, playable })),
    };
  };
  if (work.detailError) return finish("pending", work.detailError);
  if (work.releaseState === "upcoming") return finish("upcoming", "腾讯尚未上线");
  switch (availability.status) {
    case "available":
      return finish("playable", null);
    case "missing_episodes":
    case "waiting":
      if (availability.localEpisodeNumbers.length > 0) return finish("partial", partialReason(work));
      return availability.status === "waiting"
        ? finish("pending", "新发现的集数仍在等待入库")
        : finish("unavailable", "对应分季暂无已入库内容");
    case "upcoming":
      return finish("upcoming", "腾讯尚未上线");
    case "missing_season":
      return finish("unavailable", "对应分季暂无已入库内容");
    case "missing_title":
      return finish("unavailable", "暂无可播放内容");
    case "ignored":
      return finish("unavailable", "管理员已忽略该作品的缺片判断");
    case "needs_review":
      return finish("pending", work.match.reason ?? availability.reason ?? "正在自动核验");
    default:
      return finish("pending", availability.reason ?? work.match.reason ?? "等待上游资料");
  }
}
