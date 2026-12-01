import { z } from "zod";
import type { TencentAvailabilityStatus, TencentBoard, TencentCategory } from "./tencent-anime";

/**
 * 腾讯榜单系统虚拟库的稳定业务键。
 * 名称、海报和简介可由管理员修改，但业务键与市场 ID 一旦创建不再变化。
 */
export const tencentSystemLibraryKeys = [
  "tencent:hot",
  "tencent:search",
  "tencent:rising",
  "tencent:upcoming",
] as const;
export type TencentSystemLibraryKey = (typeof tencentSystemLibraryKeys)[number];

export interface TencentSystemLibraryDefinition {
  key: TencentSystemLibraryKey;
  board: TencentBoard;
  name: string;
  description: string;
}

export const tencentSystemLibraryDefinitions: readonly TencentSystemLibraryDefinition[] = [
  {
    key: "tencent:hot",
    board: "hot",
    name: "腾讯视频 · 热播榜",
    description: "按腾讯视频官方热播榜自动维护的虚拟媒体库，仅收录已可靠关联且实际可播放的 Emby 作品。",
  },
  {
    key: "tencent:search",
    board: "search",
    name: "腾讯视频 · 热搜榜",
    description: "按腾讯视频官方热搜榜自动维护的虚拟媒体库，仅收录已可靠关联且实际可播放的 Emby 作品。",
  },
  {
    key: "tencent:rising",
    board: "rising",
    name: "腾讯视频 · 飙升榜",
    description: "按腾讯视频官方飙升榜自动维护的虚拟媒体库，仅收录已可靠关联且实际可播放的 Emby 作品。",
  },
  {
    key: "tencent:upcoming",
    board: "upcoming",
    name: "腾讯视频 · 期待榜",
    description: "按腾讯视频官方期待榜自动维护的虚拟媒体库。期待榜只是榜单名称，已上线且实际可播放的作品同样进入本库。",
  },
];

export const tencentSystemLibraryBoards: Record<TencentSystemLibraryKey, TencentBoard> = {
  "tencent:hot": "hot",
  "tencent:search": "search",
  "tencent:rising": "rising",
  "tencent:upcoming": "upcoming",
};

/** 分类榜单合并顺序：名次优先排序，名次并列时按此固定分类顺序，再以作品身份打破并列。 */
export const tencentSystemCategoryOrder: readonly TencentCategory[] = [
  "anime",
  "tv",
  "movie",
  "variety",
  "documentary",
] as const;

export type TencentSystemSyncState = "ok" | "partial" | "stale" | "pending";

export interface TencentSystemCategoryState {
  category: TencentCategory;
  /** 官方有效配置明确未提供该分类的该榜单；不是网络错误。 */
  supported: boolean;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  error: string | null;
  count: number;
}

/** 面向查看者的可播放分类，不等同于腾讯采集模块的库存缺失结论。 */
export type TencentSystemPlayback = "playable" | "partial" | "pending" | "upcoming" | "unavailable";

export interface TencentSystemMapping {
  embyItemId: string;
  type: "Movie" | "Series";
  title: string;
  season: number | null;
  /** 例如「第 5 季」；年份综艺保留统计范围说明。 */
  seasonLabel: string | null;
  playable: boolean;
}

export interface TencentSystemWork {
  cid: string;
  title: string;
  year: number | null;
  /** 默认来源分类：最佳名次所对应的分类。 */
  category: TencentCategory;
  /** 本库内最佳名次（分类榜内名次）。 */
  rank: number;
  /** 本库内全部来源分类与名次，保留全部来源关系。 */
  ranks: Array<{ category: TencentCategory; rank: number }>;
  playback: TencentSystemPlayback;
  playbackReason: string | null;
  /** 目标季（剧集类）或 null（电影）。 */
  targetSeason: number | null;
  seasonLabel: string | null;
  directoryScopeLabel: string | null;
  totalEpisodes: number | null;
  releasedEpisodes: number | null;
  missingEpisodeCount: number;
  waitingEpisodeCount: number;
  pendingEpisodeCount: number;
  /** 已确认缺失的集／期标签，复用腾讯采集口径。 */
  missingEpisodeLabels: string[];
  holdingEpisodeCount: number;
  /** 当前查看者可播放映射中的首个 Emby 条目 ID；无可见条目时为 null，用于详情海报。 */
  posterEmbyItemId?: string | null;
  mappings: TencentSystemMapping[];
  sourceAvailability: TencentAvailabilityStatus | null;
}

export interface TencentSystemLibrarySummary {
  key: TencentSystemLibraryKey;
  board: TencentBoard;
  boardLabel: string;
  syncState: TencentSystemSyncState;
  /** 完整数据时间：各已提供分类最近一次成功同步时间中最早的一个。 */
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  /** 构建快照时的错误；分类级错误见 categories。 */
  error: string | null;
  /** 腾讯片单作品数（当前在榜、去重后）。 */
  workCount: number;
  /** 实际播放器条目数（按真实 Emby 身份去重后）。 */
  playerEntryCount: number;
  categories: TencentSystemCategoryState[];
  /** 快照构建时间。 */
  builtAt: string | null;
}

export interface TencentSystemViewer {
  /** account＝按当前绑定账号过滤；server＝管理员服务器库存口径（无播放器绑定时）。 */
  scope: "account" | "server";
  available: boolean;
  reason: string | null;
  /** 当前账号可播放的腾讯作品数；无法判断时为 null，不能用管理员数量代替。 */
  playableWorkCount: number | null;
  /** 当前账号可见的实际播放器条目数；无法判断时为 null。 */
  playableEntryCount: number | null;
}

export interface TencentSystemLibraryDetails extends TencentSystemLibrarySummary {
  works: TencentSystemWork[];
  total: number;
  startIndex: number;
  limit: number;
  viewer: TencentSystemViewer;
}

/** 市场卡片上的轻量同步信息，不含任何账号级可播放数量。 */
export interface TencentSystemMarketSummary {
  key: TencentSystemLibraryKey;
  board: TencentBoard;
  boardLabel: string;
  syncState: TencentSystemSyncState;
  lastSuccessAt: string | null;
  workCount: number;
}

export interface TencentSystemLibraryAdminView {
  id: string;
  key: TencentSystemLibraryKey;
  name: string;
  description: string | null;
  published: boolean;
  posterImageTag: string | null;
  posterAspectRatio: number | null;
  summary: TencentSystemLibrarySummary;
}

export interface TencentSystemLibraryAdminCatalog {
  libraries: TencentSystemLibraryAdminView[];
  syncing: boolean;
  lastBuildAt: string | null;
  lastError: string | null;
}

/** 管理员可维护的字段：系统成员由后台维护，不能经此接口逐项增删。 */
export const TencentSystemLibraryUpdateSchema = z.strictObject({
  name: z.string().trim().min(1).max(60).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  published: z.boolean().optional(),
});
export type TencentSystemLibraryUpdateInput = z.input<typeof TencentSystemLibraryUpdateSchema>;

export const tencentSystemDetailsLimits = { maxLimit: 100, defaultLimit: 40 } as const;
