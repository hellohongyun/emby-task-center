import type { EmbyFollowEpisode, EmbyFollowSeries, FollowSeason } from "./source-types";
import {
  conflictingEpisodeSeasons,
  independentSeasonAlignments,
  pathParts,
  seasonHints,
  type indexSeasonEvidence,
  type SeasonAlignment,
} from "./season-evidence";

export interface LocalSeasonGroup {
  series: EmbyFollowSeries;
  localSeason: number | null;
  episodes: EmbyFollowEpisode[];
  numberedGroups: number;
}

interface SeasonChoice {
  season: number | null;
  offset: number | null;
  affected: number[] | null;
  ordinal: boolean;
  match?: "number" | "metadata" | "alternate_order" | "manual";
}

export function groupEmbySeasons(series: EmbyFollowSeries[]): LocalSeasonGroup[] {
  return series.flatMap((source) => {
    const groups = new Map<number | null, EmbyFollowEpisode[]>();
    for (const episode of source.episodes) {
      const localSeason =
        episode.seasonNumber != null && Number.isSafeInteger(episode.seasonNumber) && episode.seasonNumber >= 0
          ? episode.seasonNumber
          : null;
      const items = groups.get(localSeason) ?? [];
      items.push(episode);
      groups.set(localSeason, items);
    }
    const numberedGroups = [...groups.keys()].filter((season) => season != null && season > 0).length;
    return [...groups].map(([localSeason, episodes]) => ({ series: source, localSeason, episodes, numberedGroups }));
  });
}

function explicitSeasonHints(group: LocalSeasonGroup): { strong: number[]; weak: number[] } {
  const ordinal = group.localSeason;
  const hints = new Set<number>();
  const weak: number[] = [];
  if (ordinal !== 0 && group.numberedGroups <= 1) {
    const nameHints = seasonHints(group.series.name);
    for (const hint of nameHints) hints.add(hint);
    const folder = pathParts(group.series.path).at(-1) ?? null;
    for (const hint of seasonHints(folder)) {
      const localFolder = hint === ordinal && /^(?:season\s*|s)\d+$/i.test(folder ?? "");
      if (!localFolder || !nameHints.length) hints.add(hint);
    }
  }
  const files = new Map<number, Set<number>>();
  for (const episode of group.episodes) {
    if (episode.number == null) continue;
    const parts = pathParts(episode.path);
    const candidates = [...seasonHints(parts.at(-1) ?? null), ...seasonHints(parts.at(-2) ?? null)];
    for (const hint of candidates) {
      // The usual Emby Season 01 subfolder is not independent evidence for a split Series.
      if (hint === ordinal) continue;
      const evidence = files.get(hint) ?? new Set<number>();
      evidence.add(episode.number);
      files.set(hint, evidence);
    }
  }
  for (const [hint, evidence] of files) {
    if (evidence.size >= 2) hints.add(hint);
    else weak.push(hint);
  }
  return { strong: [...hints], weak };
}

export function mayContainRegularEpisodes(group: LocalSeasonGroup): boolean {
  if (group.numberedGroups > 0) return false;
  const specialsName = /(?:specials?|特别篇|特典|番外)/i;
  if (specialsName.test(group.series.name) || specialsName.test(pathParts(group.series.path).at(-1) ?? ""))
    return false;
  return group.episodes.some(
    ({ number, path }) =>
      number != null &&
      !pathParts(path)
        .slice(-2)
        .some((part) => specialsName.test(part) || /(?:\bseason\s*0+\b|\bs0+e\d)/i.test(part)),
  );
}

function conflicted(seasons: number[], catalog: ReadonlyMap<number, FollowSeason>): SeasonChoice {
  const existing = seasons.filter((season) => catalog.has(season));
  return { season: null, offset: null, affected: existing.length ? [...new Set(existing)] : null, ordinal: false };
}

function aligned(season: number, matches: SeasonAlignment[], ordinal = false): SeasonChoice {
  const offsets = [...new Set(matches.filter((match) => match.season === season).map((match) => match.offset))];
  return {
    season,
    offset: offsets.length > 1 ? null : (offsets[0] ?? 0),
    affected: [season],
    ordinal,
    match: offsets.length ? "metadata" : "number",
  };
}

export function mapEmbySeason(
  group: LocalSeasonGroup,
  catalog: ReadonlyMap<number, FollowSeason>,
  evidence: ReturnType<typeof indexSeasonEvidence>,
  manual?: number,
  standalonePart?: number,
): SeasonChoice {
  const standard = mapStandardSeason(group, catalog, evidence, manual, standalonePart);
  if (manual != null || (standard.season != null && standard.offset != null) || group.localSeason == null)
    return standard;
  const alternate = group.series.alternateSeasons?.get(group.localSeason);
  return alternate != null && catalog.has(alternate)
    ? { ...aligned(alternate, []), match: "alternate_order" }
    : standard;
}

function mapStandardSeason(
  group: LocalSeasonGroup,
  catalog: ReadonlyMap<number, FollowSeason>,
  evidence: ReturnType<typeof indexSeasonEvidence>,
  manual?: number,
  standalonePart?: number,
): SeasonChoice {
  const alignments = independentSeasonAlignments(group.episodes, evidence);
  const matches = alignments.filter(({ offset, titles, dates, ids, overviews, anchors }) =>
    offset === 0
      ? titles >= 2 || dates >= 3 || ids >= 2 || overviews >= 2
      : anchors >= 3 && (titles >= 2 || dates >= 3 || ids >= 2 || overviews >= 3),
  );
  const corroborated = alignments.filter(
    ({ titles, dates, ids, overviews, anchors }) =>
      anchors >= 2 || ids > 0 || (titles > 0 && dates > 0) || (overviews > 0 && (titles > 0 || dates > 0)),
  );
  if (manual != null) {
    if (!catalog.has(manual)) return conflicted([], catalog);
    if (matches.length && !matches.some((match) => match.season === manual))
      return { season: manual, offset: null, affected: [manual], ordinal: false };
    if (!matches.length && corroborated.some((match) => match.season === manual && match.offset !== 0))
      return { season: manual, offset: null, affected: [manual], ordinal: false };
    return { ...aligned(manual, matches), match: "manual" };
  }
  const hints = explicitSeasonHints(group);
  const onlySeason = catalog.size === 1 && standalonePart != null ? catalog.keys().next().value : undefined;
  const catalogSeason = (season: number) => (season === standalonePart && onlySeason != null ? onlySeason : season);
  const strong = hints.strong.map(catalogSeason);
  const weak = hints.weak.map(catalogSeason);
  const ordinal = group.localSeason == null ? null : catalogSeason(group.localSeason);
  const candidates = [...new Set([...strong, ...matches.map((match) => match.season)])];
  if (new Set(matches.map((match) => match.season)).size > 1) return conflicted([], catalog);
  if (candidates.length > 1 || (candidates.length === 1 && !catalog.has(candidates[0]!)))
    return conflicted(candidates, catalog);
  const nominal = candidates[0] ?? ordinal;
  const contradictory = corroborated.filter(({ season, offset }) => season !== nominal || offset !== 0);
  if (!matches.length && contradictory.length) {
    const affected = [...candidates, nominal ?? 0, ...contradictory.map((match) => match.season)];
    return conflicted(affected, catalog);
  }
  if (group.episodes.length === 1 && weak.some((hint) => !candidates.includes(hint)))
    return conflicted([...candidates, ...weak, group.localSeason ?? 0], catalog);
  if (candidates.length === 1) return aligned(candidates[0]!, matches);
  if (weak.length) return conflicted([...weak, ordinal ?? 0], catalog);
  if (ordinal == null || !catalog.has(ordinal)) return conflicted([], catalog);
  const target = catalog.get(ordinal)!;
  const available = new Set(target.episodes.map((episode) => episode.number));
  const numbersOutsideSeason = group.episodes.some(
    ({ number, endNumber }) =>
      number != null && (!available.has(number) || (endNumber != null && !available.has(endNumber))),
  );
  const sameSeasonEvidence =
    alignments.length > 0 && alignments.every(({ season, offset }) => season === ordinal && offset === 0);
  return numbersOutsideSeason && !sameSeasonEvidence ? conflicted([], catalog) : aligned(ordinal, [], true);
}

export type ProjectionIssue = "outside_catalog" | "number_conflict";

export function projectEmbyCoverage(
  group: LocalSeasonGroup,
  expected: FollowSeason,
  offset: number,
  evidence?: ReturnType<typeof indexSeasonEvidence>,
  onFile?: (episode: EmbyFollowEpisode, result: number | ProjectionIssue) => void,
): { covered: Set<number>; outsideCatalog: Set<number>; incomplete: boolean; conflictingSeasons: Set<number> } {
  const available = new Set(expected.episodes.map((episode) => episode.number));
  const covered = new Set<number>();
  const outsideCatalog = new Set<number>();
  const conflictingSeasons = new Set<number>();
  let incomplete = false;
  for (const localEpisode of group.episodes) {
    const { number, endNumber } = localEpisode;
    const end = endNumber ?? number;
    if (
      number == null ||
      end == null ||
      !Number.isSafeInteger(number) ||
      !Number.isSafeInteger(end) ||
      number <= 0 ||
      end < number ||
      end - number >= available.size
    ) {
      incomplete = true;
      onFile?.(localEpisode, "number_conflict");
      continue;
    }
    const first = number - offset;
    const last = end - offset;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1) {
      incomplete = true;
      onFile?.(localEpisode, "number_conflict");
      continue;
    }
    const conflicts = evidence
      ? conflictingEpisodeSeasons(localEpisode, evidence, expected.seasonNumber, first, last)
      : [];
    if (conflicts.length) {
      incomplete = true;
      for (const season of conflicts) conflictingSeasons.add(season);
      onFile?.(localEpisode, "number_conflict");
      continue;
    }
    let outside = false;
    for (let episode = first; episode <= last; episode++) {
      if (available.has(episode)) {
        covered.add(episode);
        onFile?.(localEpisode, episode);
      } else {
        outsideCatalog.add(episode);
        outside = true;
      }
    }
    if (outside) onFile?.(localEpisode, "outside_catalog");
  }
  return { covered, outsideCatalog, incomplete, conflictingSeasons };
}
