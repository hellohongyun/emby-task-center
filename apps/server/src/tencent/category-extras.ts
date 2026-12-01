import type { TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import { episodeNumber, parsePositiveVideo, record, str, type RecordValue } from "./parsers";

/** Explicit short extras mixed into verified drama/documentary episode directories. */
export function categoryExtra(
  card: RecordValue,
  cid: string,
  category: TencentCategory,
  numbered: boolean,
  now: number,
  clips?: ReadonlySet<string>,
) {
  if (!numbered || !["tv", "documentary"].includes(category)) return null;
  const p = record(card.params),
    label = str(p.title).trim();
  if (episodeNumber(p)) return null;
  if (clips?.has(str(p.vid))) {
    const video = parsePositiveVideo(card, cid, now);
    return video ? { id: video.id, title: video.title, reason: "官方精彩片花目录中的附加视频" } : null;
  }
  if (p.c_full === "0" && /^(?:[^:：]{0,16}回顾|金句大赏|高光时刻)[:：]/.test(label)) {
    const video = parsePositiveVideo(card, cid, now);
    return video ? { id: video.id, title: video.title, reason: "来源明确回顾或高光附加视频" } : null;
  }
  if (p.c_full !== "0" || p.is_no_store_watch_history !== "1") return null;
  const reason = /^(?:采访|主创访谈)$/.test(label)
    ? "采访附加视频"
    : /^彩蛋\s*\d+$/.test(label)
      ? "彩蛋附加视频"
      : null;
  if (!reason) return null;
  const video = parsePositiveVideo(card, cid, now);
  return video ? { id: video.id, title: video.title, reason } : null;
}
