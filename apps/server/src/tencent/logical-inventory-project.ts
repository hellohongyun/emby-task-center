import type { InventoryCandidate } from "./match";
import type { LogicalSourceEpisode, LogicalInventoryIssue, LogicalInventoryMapping } from "./logical-inventory";
export function projectLogicalCandidate<T extends InventoryCandidate>(
  candidate: T,
  sources: Map<number, LogicalSourceEpisode>,
  projected: Map<string, number | null>,
  mappings: LogicalInventoryMapping[],
  issues: LogicalInventoryIssue[],
) {
  const project = <E extends { season: number | null; number: number | null }>(entries: E[]) => {
    const seen = new Set<string>();
    return entries.flatMap((entry) => {
      const key = `${entry.season}:${entry.number}`,
        number = projected.has(key) ? projected.get(key)! : entry.number;
      const identity = `${entry.season}:${number}`;
      if (number == null || seen.has(identity)) return [];
      seen.add(identity);
      const mapping = mappings.find(
        (item) =>
          item.season === entry.season &&
          item.logicalNumber === number &&
          item.status === "complete" &&
          item.physicalNumbers.length === 2,
      );
      const source = mapping ? sources.get(number) : undefined;
      return [
        {
          ...entry,
          number,
          ...(source
            ? {
                durationSeconds: sourceDuration(source),
                title: source.title ?? `第${number}集`,
                subtitle: source.subtitle,
              }
            : {}),
        },
      ];
    });
  };
  const copy = {
    ...candidate,
    episodes: project(candidate.episodes),
    remoteInventory: candidate.remoteInventory ? project(candidate.remoteInventory) : undefined,
    seasonDetails: candidate.seasonDetails?.map((season) => ({
      ...season,
      episodes: project((season.episodes ?? []).map((episode) => ({ ...episode, season: season.season }))).map(
        ({ season: _season, ...episode }) => {
          const mapping = mappings.find(
            (entry) =>
              entry.season === season.season &&
              entry.logicalNumber === episode.number &&
              entry.status === "complete" &&
              entry.physicalNumbers.length === 2,
          );
          return mapping ? { ...episode, durationSeconds: sourceDuration(sources.get(episode.number)) } : episode;
        },
      ),
    })),
    logicalIssues: issues,
    logicalMappings: mappings,
  };

  return copy;
}
function sourceDuration(episode: LogicalSourceEpisode | undefined): number | undefined {
  if (!episode?.parts) return episode?.durationSeconds ?? undefined;
  const durations = episode.parts.map((part) => part.durationSeconds);
  return durations.every((duration) => typeof duration === "number" && duration > 0)
    ? durations.reduce<number>((sum, duration) => sum + duration!, 0)
    : undefined;
}
