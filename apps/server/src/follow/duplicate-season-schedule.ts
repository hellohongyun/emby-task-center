import { dateOnly, indexSeasonEvidence, overviewKey, titleKey } from "./season-evidence";
import type { FollowSeason } from "./source-types";

interface ScheduleCandidate {
  tmdbId: number;
  season: FollowSeason;
}

type CatalogIndex = ReturnType<typeof indexSeasonEvidence>;
type Episode = FollowSeason["episodes"][number];

function compareEvidence<T>(
  number: number,
  first: T | null,
  second: T | null,
  firstIndex: ReadonlyMap<T, { number: number } | null>,
  secondIndex: ReadonlyMap<T, { number: number } | null>,
) {
  const firstMatch = first == null ? undefined : secondIndex.get(first);
  const secondMatch = second == null ? undefined : firstIndex.get(second);
  return {
    supports: first != null && first === second && firstMatch?.number === number && secondMatch?.number === number,
    misplaced:
      (firstMatch != null && firstMatch.number !== number) || (secondMatch != null && secondMatch.number !== number),
    different: first != null && second != null && first !== second,
  };
}

function numberedEpisodes(season: FollowSeason): Map<number, Episode> | undefined {
  if (season.complete !== true || !Number.isSafeInteger(season.seasonNumber) || season.seasonNumber <= 0)
    return undefined;
  const episodes = new Map<number, Episode>();
  for (const episode of season.episodes) {
    if (!Number.isSafeInteger(episode.number) || episode.number <= 0 || episodes.has(episode.number)) return undefined;
    episodes.set(episode.number, episode);
  }
  return episodes.size ? episodes : undefined;
}

function matchingEpisode(
  primary: Episode,
  alternate: Episode,
  primaryIndex: CatalogIndex,
  alternateIndex: CatalogIndex,
) {
  const { number } = primary;
  const title = compareEvidence(
    number,
    titleKey(primary.name),
    titleKey(alternate.name),
    primaryIndex.titles,
    alternateIndex.titles,
  );
  const synopsis = compareEvidence(
    number,
    overviewKey(primary.overview) || null,
    overviewKey(alternate.overview) || null,
    primaryIndex.overviews,
    alternateIndex.overviews,
  );
  const id = compareEvidence(
    number,
    primary.tmdbEpisodeId ?? null,
    alternate.tmdbEpisodeId ?? null,
    primaryIndex.ids,
    alternateIndex.ids,
  );
  const matches = [title, synopsis, id].filter(({ supports }) => supports).length;
  const conflict =
    id.misplaced || title.misplaced || synopsis.misplaced || (!matches && (title.different || synopsis.different));
  return { matches, conflict };
}

function verifySchedule(primary: FollowSeason, alternate: FollowSeason, today: string, primaryIndex: CatalogIndex) {
  const episodes = numberedEpisodes(alternate);
  const count = primary.episodes.length;
  if (!episodes || episodes.size !== count) return undefined;
  const alternateIndex = indexSeasonEvidence([alternate]);
  const dates = new Map<number, string>();
  let anchors = 0;
  for (const episode of primary.episodes) {
    const counterpart = episodes.get(episode.number);
    if (!counterpart) return undefined;
    const { matches, conflict } = matchingEpisode(episode, counterpart, primaryIndex, alternateIndex);
    if (conflict) return undefined;
    const proven = matches >= (count < 3 ? 2 : 1);
    if (proven) anchors++;
    const baseDate = dateOnly(episode.airDate);
    const alternateDate = dateOnly(counterpart.airDate);
    if (baseDate && alternateDate && baseDate !== alternateDate && (baseDate >= today || alternateDate >= today))
      return undefined;
    if (proven && !baseDate && alternateDate) dates.set(episode.number, alternateDate);
  }
  const minimumAnchors = Math.max(Math.min(3, count), Math.ceil(count * 0.75));
  return anchors >= minimumAnchors && dates.size ? dates : undefined;
}

/** Supplement known historical broadcasts using the same episodes in an independent TMDB entry. */
export function mergeDuplicateSeasonSchedule(
  primary: FollowSeason,
  alternatives: readonly ScheduleCandidate[],
  today: string,
): FollowSeason {
  if (
    dateOnly(today) !== today ||
    !numberedEpisodes(primary) ||
    primary.episodes.every(({ airDate }) => dateOnly(airDate))
  )
    return primary;
  const primaryIndex = indexSeasonEvidence([primary]);
  const verified = alternatives.flatMap((candidate) => {
    if (!Number.isSafeInteger(candidate.tmdbId) || candidate.tmdbId <= 0) return [];
    const dates = verifySchedule(primary, candidate.season, today, primaryIndex);
    return dates ? [{ ...candidate, dates }] : [];
  });
  verified.sort((a, b) => a.tmdbId - b.tmdbId || a.season.seasonNumber - b.season.seasonNumber);
  const first = verified[0];
  if (
    !first ||
    ![...first.dates.values()].some((date) => date < today) ||
    verified.some(
      ({ dates }) =>
        dates.size !== first.dates.size || [...dates].some(([number, date]) => date !== first.dates.get(number)),
    )
  )
    return primary;
  return {
    ...primary,
    scheduleSource: { tmdbId: first.tmdbId, seasonNumber: first.season.seasonNumber },
    episodes: primary.episodes.map((episode) => {
      const date = first.dates.get(episode.number);
      return date && date < today ? { ...episode, supplementalAirDate: date } : episode;
    }),
  };
}
