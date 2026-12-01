import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { classifyTencentExtra } from "./source-extras";
import {
  children,
  episodeNumber,
  isDirectoryNavigation,
  parsePositiveVideo,
  record,
  str,
  type RecordValue,
} from "./parsers";

/** A separately marked feature is not assigned an invented episode number. */
export function parseSingleFeature(
  card: RecordValue,
  details: TencentWorkDetails,
  now: number,
): TencentWorkDetails["feature"] | null {
  const p = record(card.params);
  const explicitlySingle =
    details.category === "movie" || details.totalEpisodes === 1 || /^全\s*1\s*集$/.test(str(p.sub_title).trim());
  if (
    p.is_all_data !== "true" ||
    p.has_next === "true" ||
    p.has_front === "true" ||
    str(p.next_page_context) ||
    !explicitlySingle ||
    (details.totalEpisodes !== null && details.totalEpisodes !== 1)
  )
    return null;
  const entries = children(card).filter((c) => {
    const raw = record(c.params);
    return (
      !isDirectoryNavigation(c) &&
      !classifyTencentExtra(c, details.id) &&
      !(c.type === "pc_web_episode_list" && raw.cid === details.id && raw.is_trailer === "1")
    );
  });
  if (entries.length !== 1) return null;
  const raw = record(entries[0].params);
  // Keep the established numbered-TV path unchanged. This feature has no fabricated episode number.
  if (episodeNumber(raw)) return null;
  const video = parsePositiveVideo(entries[0], details.id, now);
  // Missing timestamps remain null; explicit future or invalid timestamps are rejected by the shared parser.
  return video;
}
