import type { TencentEpisode } from "@emby-task-center/contracts/tencent-anime";
import { parsePositiveVideo, record, str, type RecordValue } from "./parsers";

export interface VarietyMarker {
  number: number;
  label: string;
  period: NonNullable<TencentEpisode["period"]>;
  part: "上" | "中" | "下" | null;
}

function dateKey(year: string, month: string, day: string): string | null {
  const date = `${year}-${month}-${day}`,
    parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

/** Only explicit issue/date markers at the source title boundary establish a period. */
export function varietyMarker(params: RecordValue): VarietyMarker | null {
  const titles = [str(params.title).trim(), str(params.c_title_output).trim()].filter(Boolean);
  const found = titles.flatMap<VarietyMarker>((title) => {
    const issue = title.match(/^第\s*(\d{1,4})\s*期\s*[（(]?(上|中|下)?[）)]?(?=[:：\s·|｜]|$)/);
    if (issue && Number(issue[1]) > 0)
      return [
        {
          number: Number(issue[1]),
          label: `第${Number(issue[1])}期`,
          period: { issue: Number(issue[1]) },
          part: (issue[2] ?? null) as VarietyMarker["part"],
        },
      ];
    const dated = title.match(/^(20\d{2})[-/.]?(\d{2})[-/.]?(\d{2})(?:期)?\s*[（(]?(上|中|下)?[）)]?(?=[:：\s·|｜]|$)/);
    const date = dated && dateKey(dated[1], dated[2], dated[3]);
    return dated && date
      ? [
          {
            number: Number(date.replaceAll("-", "")),
            label: `${date}期`,
            period: { date },
            part: (dated[4] ?? null) as VarietyMarker["part"],
          },
        ]
      : [];
  });
  if (!found.length || found.some((marker) => marker.number !== found[0].number || marker.part !== found[0].part))
    return null;
  return found[0];
}

export function varietyExtraReason(params: RecordValue, chapter?: string): string | null {
  if (chapter && /^(?:加更|纯享|特辑|花絮|直播回放|会员专享|衍生)$/.test(chapter)) return `综艺${chapter}附加内容`;
  const title = str(params.title).trim() || str(params.c_title_output).trim();
  if (
    /^(?:第\s*\d+\s*期\s*(?:[（(]?[上中下][）)]?)?\s*)?(?:还有|特别|超前)?(?:会员)?(?:加更|纯享|特辑|花絮|直播回放)(?:版)?(?:[上中下])?(?:第\s*\d+\s*期)?(?=[:：\s·|｜]|$)/.test(
      title,
    )
  )
    return "综艺加更、纯享或特辑附加内容";
  if (
    /^[^:：]{1,16}(?:特辑|纯享|回顾)(?:\s*第\s*\d+\s*期[上中下]?)?(?=[:：\s·|｜]|$)/.test(title) ||
    /^特别企划[:：]/.test(title)
  )
    return "综艺明确特辑、纯享或回顾附加内容";
  return /^(?:先导(?:片)?\d*|预热片)(?:上|中|下)?(?=[:：\s·|｜]|$)/.test(title) ? "综艺先导或预热附加内容" : null;
}

export function createVarietyCollector(cid: string, now: () => number, expectedIssues?: number | null) {
  const groups = new Map<number, Array<{ episode: TencentEpisode; marker: VarietyMarker }>>();
  const extras = new Map<string, { id: string; title: string; reason: string }>();
  const deferred: Array<{ id: string; title: string; reason: string }> = [];
  const warnings = new Set<string>(),
    ids = new Set<string>();
  return {
    add(card: RecordValue, chapter?: string) {
      const p = record(card.params);
      if (p.is_trailer === "1") return;
      const reason = varietyExtraReason(p, chapter),
        video = parsePositiveVideo(card, cid, now());
      if (!video) {
        const future = parsePositiveVideo(card, cid, Number.MAX_SAFE_INTEGER);
        if (future?.availableAt && Date.parse(future.availableAt) > now()) return;
      }
      if (reason) {
        if (video) extras.set(video.id, { id: video.id, title: video.title, reason });
        else warnings.add("部分综艺附加视频的上线状态或身份尚未核实");
        return;
      }
      const marker = varietyMarker(p);
      if (video && !marker && /^(?:[^:：]{1,16}出发前\s*[上中下]集|毕业派对)[:：]/.test(str(p.title))) {
        deferred.push({ id: video.id, title: video.title, reason: "源计划正片期数已完整核实之外的前置或毕业特辑" });
        return;
      }
      if (!video || !marker) {
        warnings.add(`综艺内容缺少明确期号、日期或有效已上线正片身份：${str(p.title).slice(0, 80)}`);
        return;
      }
      if (ids.has(video.id)) {
        warnings.add("综艺目录出现重复视频身份");
        return;
      }
      ids.add(video.id);
      const values = groups.get(marker.number) ?? [];
      values.push({ marker, episode: { ...video, number: marker.number, label: marker.label, period: marker.period } });
      groups.set(marker.number, values);
    },
    finish() {
      const episodes: TencentEpisode[] = [],
        priority = { free: 0, unknown: 1, vip: 2, paid: 3 };
      for (const items of groups.values()) {
        if (items.length === 1 && items[0].marker.part === null) {
          episodes.push(items[0].episode);
          continue;
        }
        // All physical directory pages were checked before finishing this collection.
        // An aired upper is current content; an absent/future lower is not invented.
        if (items.length === 1 && items[0].marker.part === "上") {
          const episode = items[0].episode;
          episodes.push({ ...episode, label: `${items[0].marker.label}（上）`, parts: [{ ...episode, label: "上" }] });
          continue;
        }
        if (
          items.length !== 2 ||
          !items.some((i) => i.marker.part === "上") ||
          !items.some((i) => i.marker.part === "下")
        ) {
          warnings.add("综艺同一期上下分片不完整、重复或含尚未核实的中篇");
          continue;
        }
        items.sort((a, b) => (a.marker.part === "上" ? -1 : b.marker.part === "上" ? 1 : 0));
        const parts = items.map(({ episode, marker }) => ({ ...episode, label: marker.part as "上" | "下" }));
        episodes.push({
          ...items[0].episode,
          title: items[0].marker.label,
          parts,
          durationSeconds: items.reduce((sum, i) => sum + (i.episode.durationSeconds ?? 0), 0),
          access: items
            .map((i) => i.episode.access)
            .sort((a, b) => priority[a] - priority[b])
            .at(-1)!,
          availableAt:
            items
              .map((i) => i.episode.availableAt)
              .filter((date): date is string => !!date)
              .sort()
              .at(-1) ?? null,
        });
      }
      if (deferred.length) {
        const known = new Set(
          episodes
            .filter((episode) => !episode.parts || episode.parts.length === 2)
            .map((episode) => episode.period?.issue),
        );
        const proven =
          expectedIssues &&
          expectedIssues > 0 &&
          expectedIssues <= 1000 &&
          known.size === expectedIssues &&
          Array.from({ length: expectedIssues }, (_, index) => index + 1).every((issue) => known.has(issue));
        if (proven) for (const extra of deferred) extras.set(extra.id, extra);
        else warnings.add("前置或毕业特辑的归属尚需完整已上线正片期数印证，未将其直接忽略");
      }
      return {
        episodes: episodes.sort((a, b) => a.number - b.number),
        extras: [...extras.values()],
        warnings: [...warnings],
      };
    },
  };
}
