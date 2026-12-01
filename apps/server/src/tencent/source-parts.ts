import type { TencentEpisode } from "@emby-task-center/contracts/tencent-anime";
import { episodeNumber, parseEpisode, record, str, type RecordValue } from "./parsers";

interface SourcePiece {
  episode: TencentEpisode;
  label: "上" | "下" | null;
  rawTitle: string;
}
/** Keeps physical source videos separate until a complete, unambiguous logical episode is proven. */
export function createTencentEpisodeCollector(cid: string, now: () => number) {
  const groups = new Map<number, Map<string, SourcePiece>>();
  const sourceNumbers = new Map<string, number>();
  const warnings = new Set<string>();
  const rank = { free: 0, unknown: 1, vip: 2, paid: 3 };
  return {
    add(card: RecordValue) {
      const p = record(card.params),
        rawTitle = str(p.title).trim();
      const marker = rawTitle.match(/^(\d+)\s*[(（]?(上|中|下|前|后)[)）]?$/);
      const episode = parseEpisode(card, cid, now());
      if (marker && (Number(marker[1]) !== episodeNumber(p) || !["上", "下"].includes(marker[2]))) {
        warnings.add("正片分片编号或分片类型无法核实");
        return;
      }
      if (!episode) {
        if (marker) warnings.add("正片分片尚未确认上线或视频身份无效");
        return;
      }
      const priorNumber = sourceNumbers.get(episode.id);
      if (priorNumber !== undefined && priorNumber !== episode.number) {
        warnings.add("同一源视频被用于不同逻辑集号，目录身份存在冲突");
        return;
      }
      sourceNumbers.set(episode.id, episode.number);
      const group = groups.get(episode.number) ?? new Map<string, SourcePiece>();
      const piece: SourcePiece = { episode, label: marker ? (marker[2] as "上" | "下") : null, rawTitle };
      const prior = group.get(episode.id);
      if (prior && JSON.stringify(prior) !== JSON.stringify(piece)) warnings.add("同一视频的分片资料发生冲突");
      else group.set(episode.id, piece);
      groups.set(episode.number, group);
    },
    finish() {
      const episodes: TencentEpisode[] = [];
      for (const values of groups.values()) {
        const pieces = [...values.values()];
        if (pieces.length === 1 && pieces[0].label === null) {
          episodes.push(pieces[0].episode);
          continue;
        }
        const labels = pieces.map((piece) => piece.label);
        if (pieces.length !== 2 || !labels.includes("上") || !labels.includes("下")) {
          warnings.add("同一集号的上下分片不完整或存在重复冲突，尚不能核实整集完整性");
          continue;
        }
        const subtitles = new Set(pieces.map((piece) => piece.episode.subtitle?.trim()).filter(Boolean));
        if (subtitles.size > 1) {
          warnings.add("上下分片的剧集副标题冲突，尚不能合并");
          continue;
        }
        pieces.sort((a, b) => (a.label === "上" ? -1 : b.label === "上" ? 1 : 0));
        const dates = pieces.map((piece) => piece.episode.availableAt).filter((date): date is string => !!date);
        const latest = dates.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
        const access = pieces
          .map((piece) => piece.episode.access)
          .sort((a, b) => rank[a] - rank[b])
          .at(-1)!;
        const duration = pieces.reduce((sum, piece) => sum + (piece.episode.durationSeconds ?? 0), 0);
        episodes.push({
          ...pieces[0].episode,
          access,
          availableAt: latest,
          ...(subtitles.size ? { subtitle: [...subtitles][0] } : {}),
          durationSeconds: duration,
          parts: pieces.map((piece) => ({
            id: piece.episode.id,
            label: piece.label!,
            title: piece.rawTitle,
            ...(piece.episode.subtitle ? { subtitle: piece.episode.subtitle } : {}),
            durationSeconds: piece.episode.durationSeconds,
            access: piece.episode.access,
            availableAt: piece.episode.availableAt,
          })),
        });
      }
      return { episodes: episodes.sort((a, b) => a.number - b.number), warnings: [...warnings] };
    },
  };
}
