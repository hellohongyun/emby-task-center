import type { SmartMatchCandidate, SmartMatchResult, SmartMatchWork } from "./smart-match-types";
import { parseSmartTitle } from "./smart-match-title";

export interface SmartMatchedCover {
  sourceId: string;
  work: SmartMatchWork;
  result: SmartMatchResult;
  candidate?: SmartMatchCandidate;
}
/** Distinct source chapters cannot simultaneously claim overlapping local episode identities. */
export function detectTencentSmartMatchConflicts(entries: SmartMatchedCover[]): SmartMatchedCover[] {
  const changed = entries.map((entry) => ({ ...entry, result: { ...entry.result } }));
  const signature = (work: SmartMatchWork) => {
    const title = parseSmartTitle(work.title);
    return `${title.full}:${title.kind === "unknown" ? (work.contentKind ?? "unknown") : title.kind}`;
  };
  for (let index = 0; index < entries.length; index++)
    for (let otherIndex = index + 1; otherIndex < entries.length; otherIndex++) {
      const a = entries[index],
        b = entries[otherIndex];
      if (
        a.sourceId === b.sourceId ||
        a.result.state !== "matched" ||
        b.result.state !== "matched" ||
        !a.candidate ||
        !b.candidate ||
        a.candidate.rootId !== b.candidate.rootId ||
        a.candidate.embyItemId !== b.candidate.embyItemId ||
        signature(a.work) === signature(b.work)
      )
        continue;
      const parts = (entry: SmartMatchedCover) =>
        entry.result.segments ??
        (entry.result.season != null
          ? [
              {
                season: entry.result.season,
                sourceStart: Math.min(...entry.work.episodes.map((episode) => episode.number)),
                sourceEnd: Math.max(...entry.work.episodes.map((episode) => episode.number)),
                episodeOffset: entry.result.episodeOffset ?? 0,
              },
            ]
          : []);
      const overlaps = parts(a).some((x) =>
        parts(b).some(
          (y) =>
            x.season === y.season &&
            x.sourceStart + x.episodeOffset <= (y.sourceEnd == null ? Infinity : y.sourceEnd + y.episodeOffset) &&
            y.sourceStart + y.episodeOffset <= (x.sourceEnd == null ? Infinity : x.sourceEnd + x.episodeOffset),
        ),
      );
      if (!overlaps) continue;
      for (const position of [index, otherIndex])
        changed[position].result = {
          ...changed[position].result,
          state: "ambiguous",
          confidence: "medium",
          method: "cross_cover_conflict",
          reason: "不同腾讯篇章指向相同的 Emby 季集区间，请确认是否为同一版本",
          evidence: [...changed[position].result.evidence, "与另一个来源篇章的目标季集区间重叠"],
        };
    }
  return changed;
}
