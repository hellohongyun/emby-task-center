// P2：前后端共享契约的单一真源在 @emby-task-center/contracts，前端只做转发导出，
// 避免两端各写一份 "movie" | "tv" 后逐渐漂移。其余仅供前端使用的类型仍留在本文件。
import type { MediaType, RootMediaType } from "@emby-task-center/contracts/media";

export type { MediaType, RootMediaType };
/** 胶囊筛选按钮的一项（P4：原定义在 FilterChipRow.vue 里，服务器 tsc 读不了 .vue 的导出）。 */
export interface FilterOption {
  value: string;
  label: string;
}

export type AppView =
  | "home"
  | "library"
  | "virtualLibraries"
  | "tencentVideo"
  | "mediaRequests"
  | "share115"
  | "system"
  | "logs"
  | "config"
  | "submissions"
  | "libraryOrder"
  | "cardKeys";

/** 配置项来源：db=后台已保存，env=首次启动从环境变量种子导入，default=注册表默认值。 */
export type SettingSource = "db" | "env" | "default";

/** 后台配置页的单项（密钥只回掩码，value 恒为 "****"）。 */
export interface PublicSettingEntry {
  key: string;
  group: string;
  label: string;
  help?: string;
  /** 多行长文本（邮件正文、会员端提示文案）：渲染成 textarea，而不是一行 input。 */
  multiline?: boolean;
  secret: boolean;
  hasValue: boolean;
  source: SettingSource;
  value: unknown;
}

export interface SettingsGroup {
  group: string;
  label: string;
  settings: PublicSettingEntry[];
}

export interface SettingsPayload {
  groups: SettingsGroup[];
  admin: { username: string; hasPassword: boolean; mustChangePassword: boolean };
  warnings: string[];
}

export type MemberStatus = "active" | "expiring" | "expired" | "none";

export interface DashboardSummary {
  library: { roots: number; items: number; matched: number; unmatched: number };
  members: { total: number; active: number; expiring: number; expired: number; concurrencyActive: number };
}

export interface MembershipDriveExpiry {
  date: string;
  expiresAt: string;
}

export interface MemberProfile {
  qqNumber: string | null;
  joinSource: string | null;
  avatarUrl: string | null;
  avatarSyncStatus: "synced" | "pending" | "failed" | "preserved" | "unavailable" | null;
}

export type MemberProfileFields = Pick<MemberProfile, "qqNumber" | "joinSource">;

export interface SubmissionUser {
  id: number;
  email: string;
  enabled: boolean;
  portalEnabled?: boolean;
  portalAccessReason?: "withheld" | "upstream_unavailable";
  subscriptionExpiresAt: string | null;
  deferredMembershipMs?: number;
  followsDriveExpiry?: boolean;
  embyUsername: string | null;
  embyUserId: string | null;
  embyMaxStreams: number | null;
  note: string | null;
  profile?: MemberProfile;
  /** 每日投稿入库额度（管理员后台设置）。 */
  processPerDay: number;
  /** 首批投稿入库额度（管理员后台设置）。 */
  processFirstBatch: number;
  status: MemberStatus;
  concurrency: ConcurrencyMemberStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ConcurrencyMemberStatus {
  overshooting: boolean;
  notified: boolean;
  disabled: boolean;
  disabledUntil: string | null;
  remainingMs: number | null;
}

export interface EmbyUserRow {
  id: string;
  name: string;
  isAdmin: boolean;
  isHidden: boolean;
  isDisabled: boolean;
  playbackEnabled: boolean;
  enabledDevices: string[] | null;
  maxStreamingBitrate: number | null;
  lastLoginDate: string | null;
  lastActivityDate: string | null;
  activeSessions: number;
}

/** 会话正在播放的条目（剧集带季集号）。 */
export interface EmbyPlaybackItem {
  id: string | null;
  title: string;
  episodeTitle: string | null;
  type: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  /** "诛仙 S4E4 · 镇魔古洞"。 */
  displayTitle: string;
  /** "第 4 季 第 4 集"。 */
  episodeLabel: string | null;
}

/** 转码详情（只有真转码时才有）。 */
export interface EmbyPlaybackTranscoding {
  videoCodec: string | null;
  audioCodec: string | null;
  container: string | null;
  bitrate: number | null;
  width: number | null;
  height: number | null;
  audioChannels: number | null;
  framerate: number | null;
  hardwareAcceleration: string | null;
  reasons: string[];
  reasonsLabel: string;
}

/** 在线会话详情（对齐 Emby 客户端的播放状态面板）。 */
export interface EmbySessionRow {
  id: string;
  userId: string | null;
  userName: string | null;
  deviceName: string | null;
  deviceId: string | null;
  client: string | null;
  applicationVersion: string | null;
  /** 客户端来源地址（IP:端口）。 */
  remoteAddress: string | null;
  /** Emby 记录的会话最后活动时间。 */
  lastActivityDate: string | null;
  item: EmbyPlaybackItem | null;
  nowPlaying: string | null;
  nowPlayingType: string | null;
  runTimeTicks: number | null;
  positionTicks: number | null;
  positionText: string | null;
  runTimeText: string | null;
  isPaused: boolean;
  playMethod: string | null;
  /** 直接播放 / 直接串流 / 转码。 */
  playMethodLabel: string;
  /** 进度百分比；**null = 总时长未知**（Emby 没给 RunTimeTicks，算不出百分比），不是 0%。 */
  progressPercent: number | null;
  /** MKV / MP4。 */
  container: string | null;
  bitrate: number | null;
  bitrateText: string | null;
  mediaSourceName: string | null;
  /** "4K HEVC"。 */
  videoLabel: string | null;
  videoDirect: boolean | null;
  /** "Chinese EAC3 stereo (默认)"。 */
  audioLabel: string | null;
  audioDirect: boolean | null;
  audioStreams: string[];
  subtitleLabel: string | null;
  transcoding: EmbyPlaybackTranscoding | null;
  isPlaying: boolean;
}

/** 使用记录：某会员在某一天的使用情况。 */
export interface UsageDailyPoint {
  date: string;
  playMinutes: number;
  idleMinutes: number;
  logins: number;
  plays: number;
}

export interface UsageItemStat {
  title: string;
  episodeTitle: string | null;
  plays: number;
  minutes: number;
  lastAt: string;
}

/** 使用记录：单个会员在窗口内的汇总（24 个时段桶按本地时间）。 */
export interface UsageMemberSummary {
  key: string;
  email: string | null;
  embyUserId: string | null;
  userName: string | null;
  lastLoginAt: string | null;
  lastPlayAt: string | null;
  loginCount: number;
  plays: number;
  playMinutes: number;
  idleMinutes: number;
  activeDays: number;
  hourly: number[];
  daily: UsageDailyPoint[];
  topItems: UsageItemStat[];
}

export interface UsageOverview {
  range: { days: number; from: string; to: string };
  generatedAt: string;
  totals: {
    activeMembers: number;
    knownMembers: number;
    logins: number;
    plays: number;
    playHours: number;
    devices: number;
  };
  hourly: number[];
  members: UsageMemberSummary[];
}

/** 使用记录：单会员详情（时间线 + 日期×小时热力图）。 */
export interface UsageMemberDetail {
  member: UsageMemberSummary;
  events: Array<{
    id: number;
    kind: string;
    source: string;
    occurredAt: string;
    itemTitle: string | null;
    episodeTitle: string | null;
    seasonNumber: number | null;
    episodeNumber: number | null;
    deviceName: string | null;
    client: string | null;
    appVersion: string | null;
    remoteAddress: string | null;
    positionTicks: number | null;
    runTimeTicks: number | null;
    detail: string | null;
  }>;
  heatmap: Array<{ date: string; hours: number[] }>;
  recentItems: UsageItemStat[];
}

/** 使用记录：立刻采样 + 回填活动日志的返回。 */
export interface UsageRefreshResult {
  sampled: { observed: number; opened: number; extended: number; closed: number; events: number };
  activity: { fetched: number; inserted: number; unknown: number; unsupported: boolean };
}

export interface LibraryRoot {
  id: string;
  name: string;
  mediaType: RootMediaType;
  lastScannedAt?: string | null;
  lastScanStatus?: string | null;
}

export interface LibraryIdentity {
  physicalSeason: number | null;
  parsedSeason: number | null;
  episodeNumbers: number[];
  absoluteEpisodeNumbers: number[];
  numberingMode: "seasonal" | "absolute" | "unresolved";
  warning: string | null;
}

export interface LibraryItem {
  id?: string;
  databaseId?: number;
  relativePath: string;
  sourceTitle?: string;
  sourceYear?: number | null;
  posterPath?: string | null;
  tags?: string[];
  recognitionStatus?: string;
  mediaItemId?: number | null;
  confidence?: number | null;
  genres?: string[];
  cast?: string[];
  /** 入库时间（Emby 的 DateCreated；STRM 时代为文件修改时间）——「最近入库」排序用。 */
  fileModifiedAt?: string | null;
  identity: LibraryIdentity;
}

export interface LibraryScan {
  root: LibraryRoot;
  items: LibraryItem[];
  scannedAt?: string;
}

export type LogLevel = "info" | "warn" | "error";
export type LogSource = "server" | "web";
export interface LogEntry {
  id: number;
  level: LogLevel;
  source: LogSource;
  module?: string | null;
  runId?: string | null;
  event?: string | null;
  message: string;
  method: string | null;
  path: string | null;
  status: number | null;
  durationMs: number | null;
  detail: string | null;
  createdAt: string;
}
