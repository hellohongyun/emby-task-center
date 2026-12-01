import type { EmbyClient } from "../integrations/emby-client";
import type { TmdbClient } from "../tmdb/client";
import type { InventoryCandidate } from "./match";
import type { SmartContentKind, SmartSeasonEvidence } from "./smart-match-types";
import { embyEpisodeNumbers } from "../integrations/emby-episode-range";
import { inventoryContentKind } from "./content-kind";

export interface TencentIdentityEvidence {
  inventoryComplete?: boolean;
  inventory?: InventoryCandidate["remoteInventory"];
  seasons: SmartSeasonEvidence[];
  contentKind?: SmartContentKind;
  warnings?: string[];
}
export type TencentIdentityProvider = (
  candidate: InventoryCandidate,
  signal: AbortSignal,
) => Promise<TencentIdentityEvidence>;

/** Reads only metadata; never changes an Emby item or its season numbering. */
export function createTencentIdentityProvider(emby: EmbyClient, tmdb?: TmdbClient): TencentIdentityProvider {
  return async (candidate, signal) => {
    if (!emby.configured || !emby.listItemEpisodes || !candidate.embyItemId) throw new Error("Emby 分季资料不可用");
    signal.throwIfAborted();
    const episodes = await emby.listItemEpisodes(candidate.embyItemId);
    signal.throwIfAborted();
    const seasons = new Map<number, SmartSeasonEvidence>();
    const conflicts = new Set<number>();
    const warnings: string[] = [];
    const inventoryComplete = episodes.every(
      (episode) =>
        Number.isSafeInteger(episode.seasonNumber) && episode.seasonNumber != null && episode.seasonNumber >= 0,
    );
    if (!inventoryComplete) warnings.push("部分 Emby 分集缺少明确季号，暂不判断完整库存缺失");
    const mergePremiere = (season: SmartSeasonEvidence, date: string | null) => {
      if (!date || conflicts.has(season.season)) return;
      if (season.premiereDate && season.premiereDate !== date) {
        conflicts.add(season.season);
        warnings.push(`第 ${season.season} 季的首播日期证据不一致`);
        season.premiereDate = null;
        season.premiereYear = null;
      } else {
        season.premiereDate = date;
        season.premiereYear = Number(date.slice(0, 4));
      }
    };
    for (const episode of episodes) {
      if (
        !Number.isSafeInteger(episode.seasonNumber) ||
        !episode.seasonNumber ||
        episode.seasonNumber < 1 ||
        !Number.isSafeInteger(episode.episodeNumber) ||
        !episode.episodeNumber ||
        episode.episodeNumber < 1
      )
        continue;
      const season = seasons.get(episode.seasonNumber) ?? { season: episode.seasonNumber, episodes: [] };
      // A combined file is not per-episode title/runtime evidence for its first number.
      if (episode.episodeNumberEnd && episode.episodeNumberEnd !== episode.episodeNumber) {
        seasons.set(season.season, season);
        continue;
      }
      season.episodes!.push({
        number: episode.episodeNumber,
        title: episode.name,
        airDate: validDate(episode.premiereDate),
        durationSeconds:
          typeof episode.durationSeconds === "number" &&
          Number.isFinite(episode.durationSeconds) &&
          episode.durationSeconds > 0 &&
          episode.durationSeconds <= 86_400
            ? episode.durationSeconds
            : null,
      });
      // Episode 1 is the only scanned episode that can establish a season's actual premiere.
      if (episode.episodeNumber === 1) mergePremiere(season, validDate(episode.premiereDate));
      seasons.set(season.season, season);
    }
    let contentKind = candidate.contentKind;
    const localPremieresComplete =
      candidate.seasons.length > 0 &&
      candidate.seasons.every((number) => !!seasons.get(number)?.premiereDate && !conflicts.has(number));
    if (tmdb && candidate.tmdbId && !localPremieresComplete) {
      try {
        const detail = await tmdb.details("tv", candidate.tmdbId);
        signal.throwIfAborted();
        if (detail.id !== candidate.tmdbId || detail.mediaType !== "tv") throw new Error("TMDB 作品身份不符");
        const derivedKind = inventoryContentKind("", "", detail.genres?.join(" ") ?? "");
        if (derivedKind !== "unknown") {
          if (contentKind && contentKind !== "unknown" && contentKind !== derivedKind)
            warnings.push("Emby 与 TMDB 内容分类不一致，保留 Emby 已确认分类");
          else contentKind = derivedKind;
        }
        for (const metadata of detail.seasons ?? []) {
          if (!Number.isSafeInteger(metadata.seasonNumber) || metadata.seasonNumber < 1) continue;
          const season = seasons.get(metadata.seasonNumber) ?? { season: metadata.seasonNumber, episodes: [] };
          const date = validDate(metadata.airDate);
          mergePremiere(season, date);
          season.title = metadata.name;
          season.episodeCount =
            Number.isSafeInteger(metadata.episodeCount) && metadata.episodeCount >= 0 ? metadata.episodeCount : null;
          seasons.set(season.season, season);
        }
      } catch (error) {
        signal.throwIfAborted();
        warnings.push(error instanceof Error ? error.message.slice(0, 160) : "TMDB 分季资料不可用");
      }
    }
    const inventory = episodes.flatMap((episode) =>
      episode.seasonNumber != null && episode.seasonNumber > 0
        ? embyEpisodeNumbers(episode)
            .filter((number) => number > 0)
            .map((number) => ({
              season: episode.seasonNumber!,
              number,
              embyItemId: episode.id,
              title: episode.name,
              airDate: validDate(episode.premiereDate),
              durationSeconds:
                episode.episodeNumberEnd && episode.episodeNumberEnd !== episode.episodeNumber
                  ? null
                  : (episode.durationSeconds ?? null),
            }))
        : [],
    );
    return { seasons: [...seasons.values()], contentKind, warnings, inventoryComplete, inventory };
  };
}

function validDate(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return null;
  if (value.length > 10 && !Number.isFinite(Date.parse(value))) return null;
  const date = value.slice(0, 10);
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}
