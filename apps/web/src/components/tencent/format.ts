import type {
  TencentAvailabilityStatus,
  TencentCategory,
  TencentEpisode,
} from "@emby-task-center/contracts/tencent-anime";

export const statusLabels: Record<TencentAvailabilityStatus, string> = {
  available: "已入库",
  missing_title: "整部缺失",
  missing_episodes: "缺少剧集",
  missing_season: "缺少分季",
  waiting: "等待入库",
  upcoming: "待上线",
  needs_review: "正在自动核验",
  unknown: "等待上游资料",
  ignored: "已忽略",
};
export function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "尚未成功同步";
}
/** Compact clock for toolbar-level update times; the full timestamp stays available in details. */
export function formatClock(value: string | null) {
  if (!value) return "暂无";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "暂无";
  const today = new Date();
  const clock = date.toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" });
  return date.toDateString() === today.toDateString()
    ? clock
    : `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${clock}`;
}
export function categoryStatus(status: TencentAvailabilityStatus, category: TencentCategory) {
  if (category === "movie" && status === "missing_title") return "缺少影片";
  if (category === "variety" && status === "missing_episodes") return "缺少正片期数";
  return statusLabels[status];
}
export function periodList(episodes: TencentEpisode[]) {
  return episodes
    .map((episode) => {
      const title =
        episode.label?.trim() ||
        episode.period?.date ||
        (episode.period?.issue != null ? `第${episode.period.issue}期` : "") ||
        (episode.title && !/^(?:第)?\d+(?:集)?$/.test(episode.title) ? episode.title : "") ||
        (episode.number < 10000 ? `第${episode.number}期` : "期次待核实");
      return `${title}${episode.access === "paid" ? "（额外付费）" : ""}`;
    })
    .join("、");
}
export function episodeList(episodes: TencentEpisode[]) {
  const ranges: Array<{ start: number; end: number; paid: boolean }> = [];
  for (const episode of [...episodes].sort((a, b) => a.number - b.number)) {
    const paid = episode.access === "paid";
    const last = ranges[ranges.length - 1];
    if (last && last.end + 1 === episode.number && last.paid === paid) last.end = episode.number;
    else if (last?.end !== episode.number) ranges.push({ start: episode.number, end: episode.number, paid });
  }
  return ranges
    .map(({ start, end, paid }) => `${start === end ? start : `${start}–${end}`}${paid ? "（额外付费）" : ""}`)
    .join("、");
}

export function numberList(numbers: number[]) {
  return episodeList(
    numbers.map((number) => ({ id: String(number), number, title: "", access: "unknown", availableAt: null })),
  );
}
