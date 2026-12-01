import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import {
  children,
  episodeNumber,
  isDirectoryNavigation,
  parseJson,
  parsePositiveVideo,
  record,
  str,
  type RecordValue,
} from "./parsers";
import { classifyTencentExtra } from "./source-extras";

const normalize = (title: string) => title.normalize("NFKC").trim();
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Different language tracks are alternatives, never concatenated physical film segments. */
export function parseMovieVersions(
  card: RecordValue,
  details: TencentWorkDetails,
  now: number,
): Pick<TencentWorkDetails, "feature" | "featureVersions"> | null {
  const p = record(card.params);
  if (
    details.category !== "movie" ||
    (details.totalEpisodes !== null && details.totalEpisodes !== 1) ||
    p.is_all_data !== "true" ||
    p.has_next === "true" ||
    p.has_front === "true" ||
    str(p.next_page_context) ||
    str(p.front_page_context)
  )
    return null;
  const entries = children(card).filter(
    (child) =>
      !isDirectoryNavigation(child) &&
      !classifyTencentExtra(child, details.id) &&
      !(
        child.type === "pc_web_episode_list" &&
        record(child.params).cid === details.id &&
        record(child.params).is_trailer === "1"
      ),
  );
  if (entries.length < 2 || entries.length > 20) return null;
  const languages = new Set<string>(),
    ids = new Set<string>();
  const versions = [];
  for (const entry of entries) {
    const raw = record(entry.params),
      business = record(parseJson(raw.businessInfo));
    const language = str(record(business.language_info).name).trim();
    const tagLanguages = Object.values(record(parseJson(raw.imgtag_all)))
      .map(record)
      .map((tag) => str(tag.text).match(/^电影-正片-(.+)$/)?.[1])
      .filter(Boolean);
    const video = parsePositiveVideo(entry, details.id, Number.MAX_SAFE_INTEGER);
    if (
      !video ||
      episodeNumber(raw) ||
      raw.is_no_store_watch_history !== "0" ||
      business.video_category !== 1 ||
      !language ||
      tagLanguages.length !== 1 ||
      tagLanguages[0] !== language ||
      languages.has(language) ||
      ids.has(video.id)
    )
      return null;
    const suffix = new RegExp(`\\s*[（(](?:${escapeRegExp(language)}|原声)版[）)]\\s*$`);
    if (!suffix.test(str(raw.title)) || normalize(str(raw.title).replace(suffix, "")) !== normalize(details.title))
      return null;
    languages.add(language);
    ids.add(video.id);
    versions.push({ ...video, language });
  }
  if (new Set(versions.map((version) => version.durationSeconds)).size !== 1) return null;
  const released = versions.filter((version) => !version.availableAt || Date.parse(version.availableAt) <= now);
  if (!released.length) return null;
  const priority = { free: 0, vip: 1, paid: 2, unknown: 3 };
  const selected = [...released].sort((a, b) => priority[a.access] - priority[b.access])[0];
  const { language: _language, ...feature } = selected;
  return { feature, featureVersions: released };
}
