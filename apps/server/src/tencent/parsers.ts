import type {
  TencentBoardEntry,
  TencentCategory,
  TencentEpisode,
  TencentWorkDetails,
} from "@emby-task-center/contracts/tencent-anime";
import { categoryField, categorySource } from "./source-categories";

export type RecordValue = Record<string, unknown>;
export const record = (value: unknown): RecordValue =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : {};
export const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const str = (value: unknown): string => (typeof value === "string" ? value : "");
export const validId = (value: string): boolean => /^[a-zA-Z0-9]{10,20}$/.test(value);
export const positive = (value: unknown): number | null =>
  /^\d+$/.test(String(value)) && Number(value) > 0 && Number(value) <= 10000 ? Number(value) : null;
/** Durations are seconds, independent of the episode numbering domain. */
export const validDuration = (value: unknown): boolean =>
  (typeof value === "string" || typeof value === "number") &&
  /^\d+(?:\.\d+)?$/.test(String(value)) &&
  Number(value) > 0 &&
  Number(value) <= 86_400;
export function imageUrl(value: unknown): string | null {
  try {
    const url = new URL(str(value));
    return url.protocol === "https:" &&
      /(?:^|\.)qpic\.cn$/.test(url.hostname) &&
      !url.port &&
      !url.username &&
      !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
export function parseJson(value: unknown): unknown {
  try {
    return JSON.parse(str(value));
  } catch {
    return null;
  }
}
export function pageCards(value: unknown): RecordValue[] {
  const root = record(value);
  if (root.ret !== 0) throw new Error("腾讯作品接口返回错误");
  const cards = record(root.data).CardList;
  if (!Array.isArray(cards)) throw new Error("腾讯作品接口结构变化");
  return cards.map(record);
}
export function children(card: RecordValue): RecordValue[] {
  return Object.values(record(card.children_list)).flatMap((v) => array(record(v).cards).map(record));
}
export function parseSearch(value: unknown, offset: number): { entries: TencentBoardEntry[]; total: number } {
  const root = record(value),
    data = record(root.data);
  if (data.ErrCode !== 0) throw new Error("腾讯热搜接口返回错误");
  const channel = array(data.Results)
    .map(record)
    .find((v) => String(v.ChannelID) === "3");
  if (!channel) throw new Error("腾讯热搜缺少动漫分类");
  const result = record(channel.Result),
    raw = array(result.ListInfo);
  const total = positive(result.TotalNum);
  if (!total || total > 1000 || !raw.length) throw new Error("腾讯动漫热搜数据不完整");
  const entries = raw.map((v, i): TencentBoardEntry => {
    const item = record(v),
      id = str(item.ID),
      title = str(item.Query).trim();
    if (!validId(id) || !title || String(item.VideoType) !== "3") throw new Error("腾讯热搜作品身份无法确认");
    return { id, title, rank: offset + i + 1, year: null, posterUrl: imageUrl(item.HzImgURL) };
  });
  return { entries, total };
}
export function parseIntroduction(
  id: string,
  cards: RecordValue[],
  category: TencentCategory = "anime",
): TencentWorkDetails {
  const card = cards.find((c) => c.type === "pc_introduction");
  const p = record(card ? children(card)[0]?.params : null);
  if (!str(p.title) || String(p.type) !== String(categorySource(category).videoType) || p["report.cid"] !== id)
    throw new Error("腾讯作品资料或分类身份无法确认");
  // The live API can carry a generic cover_year=2010 while year gives the actual 1995/2018/2019 release.
  const validYear = (value: unknown) => {
    const parsed = positive(value);
    return parsed && parsed >= 1900 && parsed <= 2200 ? parsed : null;
  };
  const year = validYear(p.year) ?? validYear(p.cover_year);
  return {
    ...categoryField(category),
    id,
    title: str(p.title),
    year,
    premiereDate: premiereDate(p.broadcast_time),
    posterUrl: imageUrl(p.new_pic_vt || p.new_pic_hz),
    overview: str(p.cover_description),
    tmdbId: null,
    releaseState: "unknown",
    episodes: [],
    episodesComplete: false,
    totalEpisodes: positive(p.episode_all),
    updateText: str(p.holly_online_time || p.update_notify_desc) || null,
  };
}
function premiereDate(value: unknown): string | null {
  const date = str(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}
function tagText(params: RecordValue): string {
  return [params.uni_imgtag, params.imgtag_all]
    .flatMap((v) => Object.values(record(parseJson(v))).map((t) => str(record(t).text)))
    .join(" ");
}
export const episodeNumber = (params: RecordValue): number | null => {
  const direct = positive(params.title) ?? positive(params.c_title_output);
  if (direct) return direct;
  const explicit = [str(params.title), str(params.c_title_output)]
    .map((title) => title.match(/^第\s*(\d{1,4})\s*[集话話](?:\s*[:：.、·\s]|$)/)?.[1])
    .filter(Boolean);
  return explicit.length && new Set(explicit.map(Number)).size === 1 ? positive(explicit[0]) : null;
};
export function parsePositiveVideo(
  card: RecordValue,
  cid: string,
  now = Date.now(),
): Omit<TencentEpisode, "number"> | null {
  const p = record(card.params),
    id = str(p.vid);
  if (
    card.type !== "pc_web_episode_list" ||
    p.cid !== cid ||
    !validId(id) ||
    p.is_trailer !== "0" ||
    !validDuration(p.duration)
  )
    return null;
  const labels = tagText(p);
  if (/预告|花絮|片段|预约|未上线|敬请期待|无版权|不可观看|即将/.test(labels)) return null;
  const published = str(p.publish_date);
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(published)
    ? `${published.replace(" ", "T")}+08:00`
    : /^\d{4}-\d{2}-\d{2}$/.test(published)
      ? `${published}T00:00:00+08:00`
      : published;
  const date = /(?:Z|[+-]\d\d:\d\d)$/.test(normalized) ? Date.parse(normalized) : NaN;
  if (published && !Number.isFinite(date)) return null;
  if (published && premiereDate(published.slice(0, 10)) === null) return null;
  if (Number.isFinite(date) && date > now) return null;
  const access = /SVIP|超级会员|超前|点映|付费|单片购买|用券/i.test(labels)
    ? "paid"
    : /限免|免费/.test(labels)
      ? "free"
      : /VIP|会员/i.test(labels)
        ? "vip"
        : "unknown";
  return {
    id,
    title: str(p.play_title) || str(p.title),
    durationSeconds: Number(p.duration),
    ...(str(p.video_subtitle).trim() ? { subtitle: str(p.video_subtitle).trim() } : {}),
    access,
    availableAt: Number.isFinite(date) ? new Date(date).toISOString() : null,
  };
}
export function parseEpisode(card: RecordValue, cid: string, now = Date.now()): TencentEpisode | null {
  const number = episodeNumber(record(card.params));
  if (!number) return null;
  const video = parsePositiveVideo(card, cid, now);
  return video ? { ...video, number, title: video.title || `第 ${number} 集` } : null;
}

export function isDirectoryNavigation(card: RecordValue): boolean {
  const p = record(card.params);
  return (
    p["card_render@item_type"] === "28" &&
    !p.vid &&
    !p.cid &&
    p.page_type === "detail_operation" &&
    p.page_id === "vsite_episode_list" &&
    validId(new URLSearchParams(str(p.page_context)).get("cid") ?? "")
  );
}

/** Cover links are discovery evidence, never a numbered season list. */
export function relatedTencentWorks(cards: RecordValue[], ownId: string): Array<{ id: string; title: string }> {
  const works = new Map<string, { id: string; title: string }>();
  for (const card of cards.filter((c) => c.type === "pc_web_episode_list")) {
    for (const child of children(card)) {
      if (!isDirectoryNavigation(child)) continue;
      const params = record(child.params),
        id = new URLSearchParams(str(params.page_context)).get("cid")!;
      const title = str(params.title).trim();
      if (id === ownId || !title || title.length > 200 || works.has(id)) continue;
      works.set(id, { id, title });
      if (works.size === 100) return [...works.values()];
    }
  }
  return [...works.values()];
}
