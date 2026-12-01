import type { TencentSystemPlayback, TencentSystemSyncState } from "@emby-task-center/contracts/tencent-system-library";
import {
  isVirtualLibraryItemCompatible,
  type VirtualLibraryCollectionType,
  type VirtualLibraryItem,
} from "@emby-task-center/contracts/virtual-library";

export function libraryTypeLabel(type: VirtualLibraryCollectionType): string {
  return type === "movies" ? "电影" : type === "tvshows" ? "剧集" : "混合";
}

export function itemTypeLabel(type: string): string {
  const labels: Record<string, string> = { movie: "电影", series: "剧集", season: "季", episode: "分集" };
  return labels[type.toLowerCase()] ?? (type || "未知");
}

export function isSelectableWork(type: string): boolean {
  return ["movie", "series"].includes(type.toLowerCase());
}

export function sourceSelectionHint(type: VirtualLibraryCollectionType): string {
  if (type === "movies") return "电影库只允许加入电影；需要加入整部剧时，请改为混合库。";
  if (type === "tvshows") return "剧集库只允许加入整部剧；需要加入电影时，请改为混合库。";
  return "混合库可加入电影和整部剧。";
}

export function incompatibleItems(type: VirtualLibraryCollectionType, items: VirtualLibraryItem[]) {
  return items.filter((item) => !isVirtualLibraryItemCompatible(type, item.type));
}

export function incompatibleMessage(type: VirtualLibraryCollectionType, items: VirtualLibraryItem[]): string {
  return `有 ${items.length} 项内容与当前${libraryTypeLabel(type)}库类型不兼容：${items.map((item) => `《${item.name}》`).join("、")}。客户端可能无法显示这些内容，请编辑媒体库并改为“混合”。`;
}

export function selectionError(type: VirtualLibraryCollectionType, item: VirtualLibraryItem): string {
  if (!isSelectableWork(item.type)) return "请选择电影或整部剧，不单独添加季、分集或其他内容。";
  return `《${item.name}》（${itemTypeLabel(item.type)}）与当前${libraryTypeLabel(type)}库类型不兼容。${sourceSelectionHint(type)}`;
}

/**
 * 市场卡片的来源标签：腾讯榜单库与 TgtoDrive 上游库都属于「系统自带」，但口径不同。
 * 本地用户/管理员手选库没有来源标签，返回 null 由调用方决定是否显示作者。
 */
export function marketSourceLabel(source?: string | null): string | null {
  if (source === "tencent") return "腾讯视频系统";
  if (source === "tgtodrive") return "系统自带";
  return null;
}

export function isSystemMarketSource(source?: string | null): boolean {
  return source === "tencent" || source === "tgtodrive";
}

/** 市场卡片与详情共用的腾讯榜单同步状态文案；缺省按「待同步」处理。 */
export function tencentSyncLabel(state?: TencentSystemSyncState | null): string {
  const labels: Record<TencentSystemSyncState, string> = {
    ok: "正常",
    partial: "部分更新失败",
    stale: "待更新",
    pending: "待同步",
  };
  return state ? labels[state] : "待同步";
}

/** 复用市场既有的 .vm-status good/warn/muted 语气，不额外发明颜色。 */
export function tencentSyncTone(state?: TencentSystemSyncState | null): "good" | "warn" | "muted" {
  if (state === "ok") return "good";
  if (state === "partial" || state === "stale") return "warn";
  return "muted";
}

/** 面向查看者的播放结论，不等同于腾讯采集模块的库存口径。 */
export function tencentPlaybackLabel(playback?: TencentSystemPlayback | null): string {
  const labels: Record<TencentSystemPlayback, string> = {
    playable: "可播放",
    partial: "部分可播放",
    pending: "待核验",
    upcoming: "待上线",
    unavailable: "暂无可播放内容",
  };
  return playback ? labels[playback] : "待核验";
}

export function tencentPlaybackTone(playback?: TencentSystemPlayback | null): "good" | "warn" | "muted" {
  if (playback === "playable") return "good";
  if (playback === "partial" || playback === "pending") return "warn";
  return "muted";
}

const tencentCategoryLabels: Record<string, string> = {
  anime: "动漫",
  tv: "电视剧",
  movie: "电影",
  variety: "综艺",
  documentary: "纪录片",
};

export function tencentCategoryLabel(category: string): string {
  return tencentCategoryLabels[category] ?? category;
}

/** 「最近成功：…」文案；没有成功同步时给出口径一致的兜底。 */
export function tencentLastSuccessLabel(value?: string | null): string {
  if (!value) return "尚未成功同步";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString("zh-CN", { hour12: false }) : "时间未知";
}

/**
 * 作品名次：单榜显示「动漫榜 #3」，跨榜保留全部来源「电视剧 #2、动漫 #5」。
 * 名次列表为空时用作品的主分类与主名次兜底。
 */
export function tencentRankSummary(
  category: string,
  rank: number,
  ranks?: Array<{ category: string; rank: number }> | null,
): string {
  const entries = ranks?.length ? ranks : [{ category, rank }];
  if (entries.length === 1) return `${tencentCategoryLabel(entries[0]!.category)}榜 #${entries[0]!.rank}`;
  return entries.map((entry) => `${tencentCategoryLabel(entry.category)} #${entry.rank}`).join("、");
}

/** 已确认缺失的集／期标签，最多列出 max 项，剩余用「+N」收口。 */
export function tencentMissingEpisodeSummary(labels: readonly string[], max = 3): string {
  if (!labels.length) return "";
  const shown = labels.slice(0, Math.max(1, max));
  const rest = labels.length - shown.length;
  return `${shown.join("、")}${rest > 0 ? ` +${rest}` : ""}`;
}
