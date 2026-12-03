import type {
  FollowChange,
  FollowChangeSet,
  FollowEpisodeDetail,
  FollowSeasonResult,
  FollowWork,
} from "@emby-task-center/contracts/follow";

function catalogue(season: FollowSeasonResult) {
  return new Map(
    (season.episodeDetails ?? [])
      .filter((row): row is Extract<FollowEpisodeDetail, { kind: "catalog" }> => row.kind === "catalog")
      .map((row) => [row.number, row.status]),
  );
}

function schedule(season: FollowSeasonResult) {
  if (season.nextEpisode) return { episodeNumber: season.nextEpisode.number, airDate: season.nextEpisode.airDate };
  return season.premiereDate ? { episodeNumber: null, airDate: season.premiereDate } : null;
}

function seasonChanges(work: FollowWork, previous: FollowSeasonResult, current: FollowSeasonResult): FollowChange[] {
  const common = {
    workKey: work.key,
    title: work.title,
    seasonNumber: current.seasonNumber,
    seasonName: current.name,
  };
  const results: FollowChange[] = [];
  const before = catalogue(previous);
  const after = catalogue(current);
  if (before.size && after.size) {
    const added: number[] = [];
    const resolved: number[] = [];
    const missing: number[] = [];
    for (const [number, known] of after) {
      const old = before.get(number);
      if (known === "owned" && old !== "owned") {
        if (old === "missing") resolved.push(number);
        else added.push(number);
      }
      if (known === "missing" && old !== "missing") missing.push(number);
    }
    for (const [kind, values] of [
      ["episodes_added", added],
      ["missing_resolved", resolved],
      ["missing_detected", missing],
    ] as const) {
      if (values.length)
        results.push({
          ...common,
          kind,
          episodeCount: values.length,
          episodes: values.sort((a, b) => a - b).slice(0, 12),
        });
    }
  }
  const oldSchedule = schedule(previous);
  const newSchedule = schedule(current);
  if (newSchedule && !oldSchedule) results.push({ ...common, kind: "schedule_announced", ...newSchedule });
  else if (
    newSchedule &&
    oldSchedule &&
    newSchedule.airDate !== oldSchedule.airDate &&
    (newSchedule.episodeNumber === oldSchedule.episodeNumber ||
      newSchedule.episodeNumber == null ||
      oldSchedule.episodeNumber == null)
  )
    results.push({ ...common, kind: "schedule_changed", ...newSchedule });
  return results;
}

export function summarizeFollowChanges(
  previous: FollowWork[],
  current: FollowWork[],
  checkedAt: Date,
): FollowChangeSet | undefined {
  const before = new Map(previous.map((work) => [work.key, work]));
  const changes = current.flatMap((work) => {
    const prior = before.get(work.key);
    if (!prior || prior.match !== "matched" || work.match !== "matched" || work.stale) return [];
    if (prior.itemIds.length !== work.itemIds.length || !prior.itemIds.every((id) => work.itemIds.includes(id)))
      return [];
    const priorSeasons = new Map(prior.seasons.map((item) => [item.seasonNumber, item]));
    return work.seasons.flatMap((season) => {
      const beforeSeason = priorSeasons.get(season.seasonNumber);
      if (beforeSeason) return seasonChanges(work, beforeSeason, season);
      const debut = schedule(season);
      return debut
        ? [
            {
              kind: "schedule_announced" as const,
              workKey: work.key,
              title: work.title,
              seasonNumber: season.seasonNumber,
              seasonName: season.name,
              ...debut,
            },
          ]
        : [];
    });
  });
  return changes.length ? { checkedAt: checkedAt.toISOString(), items: changes.slice(0, 30) } : undefined;
}
