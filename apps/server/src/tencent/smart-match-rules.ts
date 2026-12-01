import type { SmartMatchCandidate, SmartMatchResult, SmartMatchWork, SmartSeasonEvidence } from "./smart-match-types";
import { normalizeSmartTitle, parseSmartTitle, smartEntityKeys } from "./smart-match-title";
import { inferSmartEpisodeAlignments, smartDate } from "./smart-match-episodes";
import { inferSmartMissingSeason } from "./smart-match-missing";
export const uncertain = (reason: string, evidence: string[] = []): SmartMatchResult => ({
  state: "ambiguous",
  reason,
  evidence,
  confidence: evidence.length ? "medium" : "low",
  method: "needs_evidence",
  candidates: [],
});

function selected(
  work: SmartMatchWork,
  candidate: SmartMatchCandidate,
  season: number,
  offset: number,
  method: string,
  evidence: string[],
): SmartMatchResult {
  if (!candidate.seasons.includes(season) || !candidate.embyItemId)
    return uncertain("媒体库分季或作品身份尚未确认", evidence);
  const numbers = work.episodes.map((episode) => episode.number);
  if (!numbers.length || numbers.some((number) => !Number.isInteger(number) || number + offset < 1))
    return uncertain("当前腾讯目录不能完整映射到该分季", evidence);
  return {
    state: "matched",
    libraryItemId: candidate.libraryItemId,
    season,
    episodeOffset: offset,
    confidence: "high",
    method,
    evidence: evidence.slice(0, 12),
    reason: "作品与季集对应关系已验证",
    candidates: [],
  };
}
function explicitSeason(work: SmartMatchWork, candidate: SmartMatchCandidate): number | null {
  const source = parseSmartTitle(work.title),
    target = parseSmartTitle(candidate.title);
  if (source.season == null) return null;
  if (target.season === source.season && candidate.seasons.length === 1) return candidate.seasons[0];
  return candidate.seasons.includes(source.season) ? source.season : null;
}
function dateConflict(work: SmartMatchWork, season?: SmartSeasonEvidence, toleranceDays = 0) {
  const source = smartDate(work.premiereDate),
    target = smartDate(season?.premiereDate);
  return !!source && !!target && Math.abs(Date.parse(source) - Date.parse(target)) > toleranceDays * 86400000;
}
function chapterCompatible(work: SmartMatchWork, season: SmartSeasonEvidence, candidate: SmartMatchCandidate) {
  const chapter = parseSmartTitle(work.title).chapter;
  if (!chapter || parseSmartTitle(candidate.title).chapter === chapter) return true;
  return [season.title, ...(season.aliases ?? [])].some(
    (title) => !!title && normalizeSmartTitle(title).includes(chapter),
  );
}
export function differentKnownPremiereScope(work: SmartMatchWork, candidate: SmartMatchCandidate): boolean {
  if (inferSmartMissingSeason(work, candidate)) return false;
  const sourceDate = smartDate(work.premiereDate);
  if (!sourceDate && work.year != null) {
    const explicit = explicitSeason(work, candidate);
    const season = candidate.seasonDetails?.find((item) => item.season === explicit);
    const year = season?.premiereYear ?? Number(smartDate(season?.premiereDate)?.slice(0, 4));
    const knownYear = Number.isFinite(year) ? year : explicit === 1 ? candidate.year : null;
    if (explicit != null && knownYear != null && knownYear !== work.year)
      return !inferSmartEpisodeAlignments(work, candidate).some((alignment) => alignment.longestRun >= 3);
  }
  if (!sourceDate || parseSmartTitle(work.title).chapter || !work.episodes.some((episode) => episode.number === 1))
    return false;
  if (!smartEntityKeys(work).some((key) => smartEntityKeys(candidate).includes(key))) return false;
  const details = candidate.seasons.map((number) =>
    candidate.seasonDetails?.find((season) => season.season === number),
  );
  if (
    !details.length ||
    details.some((season) => !smartDate(season?.premiereDate) || smartDate(season?.premiereDate) === sourceDate)
  )
    return false;
  // A continuous long-running season may include later episodes despite its earlier premiere.
  if (
    details.some((season) =>
      season?.episodes?.some((episode) => {
        const date = smartDate(episode.airDate);
        return !!date && date >= sourceDate && smartDate(season.premiereDate)! < sourceDate;
      }),
    )
  )
    return false;
  return !inferSmartEpisodeAlignments(work, candidate).some((alignment) => alignment.longestRun >= 3);
}

export function alignCandidate(work: SmartMatchWork, candidate: SmartMatchCandidate): SmartMatchResult {
  const missingSeason = inferSmartMissingSeason(work, candidate);
  if (missingSeason) return missingSeason;
  const directEntity =
    (!!work.tmdbId && work.tmdbId === candidate.tmdbId) ||
    smartEntityKeys(work).some((key) => smartEntityKeys(candidate).includes(key));
  const entity =
    work.tmdbId && work.tmdbId === candidate.tmdbId
      ? "TMDB 作品身份一致"
      : directEntity
        ? "基础作品名或明确别名一致"
        : "同组导航提供作品系列关系，仍需验证具体篇章";
  const evidence = [entity];
  const seasonDetails = (candidate.seasonDetails ?? []).filter(
    (season) => season.season > 0 && candidate.seasons.includes(season.season),
  );
  const anchors = inferSmartEpisodeAlignments(work, candidate);
  const strong = anchors.filter((group) => group.longestRun >= 3);
  const expected = explicitSeason(work, candidate);
  if (strong.length) {
    if (
      strong.some((group) =>
        strong.some((other) => other !== group && other.season === group.season && other.offset !== group.offset),
      )
    )
      return uncertain("同一分季出现相互矛盾的集号偏移", evidence);
    if (expected != null && strong.some((group) => group.season !== expected))
      return uncertain("片名中的季号与连续分集证据冲突", evidence);
    if (strong.length === 1) {
      const group = strong[0];
      if (
        dateConflict(
          work,
          seasonDetails.find((season) => season.season === group.season),
          7,
        )
      )
        return uncertain("分集标题与季首播日期证据冲突", [...evidence, ...group.evidence.slice(0, 3)]);
      return selected(
        work,
        candidate,
        group.season,
        group.offset,
        group.approximateCount ? "episode_titles_approx" : "episode_titles",
        [...evidence, `连续 ${group.longestRun} 集的独立标题与集号偏移一致`, ...group.evidence],
      );
    }
    const parts = strong
      .map((group) => {
        const season = seasonDetails.find((item) => item.season === group.season);
        return {
          libraryItemId: candidate.libraryItemId,
          season: group.season,
          sourceStart: 1 - group.offset,
          sourceEnd:
            season?.episodeCount && Number.isInteger(season.episodeCount) ? season.episodeCount - group.offset : null,
          episodeOffset: group.offset,
        };
      })
      .sort((a, b) => a.sourceStart - b.sourceStart);
    for (const [index, part] of parts.entries()) {
      const next = parts[index + 1];
      if (next && part.sourceEnd == null) {
        const previousAnchor = strong.find((group) => group.season === part.season)!;
        const nextAnchor = strong.find((group) => group.season === next.season)!;
        if (
          Math.max(...previousAnchor.sourceNumbers) !== next.sourceStart - 1 ||
          Math.min(...nextAnchor.sourceNumbers) !== next.sourceStart
        )
          return uncertain("跨季边界缺少权威季长度或连续相邻分集证据", evidence);
        part.sourceEnd = next.sourceStart - 1;
      }
      if (part.sourceStart < 1 || (next && part.sourceEnd !== next.sourceStart - 1))
        return uncertain("跨季映射存在重叠或未解释的区间", evidence);
    }
    if (
      work.episodes.some(
        (episode) =>
          !parts.some(
            (part) =>
              episode.number >= part.sourceStart && (part.sourceEnd == null || episode.number <= part.sourceEnd),
          ),
      )
    )
      return uncertain("已上线正片存在尚未验证的跨季区间", evidence);
    return {
      state: "matched",
      libraryItemId: candidate.libraryItemId,
      season: parts[0].season,
      episodeOffset: parts[0].episodeOffset,
      segments: parts,
      method: "cross_season_titles",
      confidence: "high",
      evidence: [...evidence, "每个分季均有至少三集连续标题证据，且跨季边界已验证"],
      reason: "连续集号跨季对应已验证",
      candidates: [],
    };
  }
  if (anchors.length) evidence.push("存在零散分集标题线索，尚不足以验证连续对应");
  const sourceDate = smartDate(work.premiereDate);
  const dates = sourceDate ? seasonDetails.filter((season) => smartDate(season.premiereDate) === sourceDate) : [];
  const sourceStartsAtOne = work.episodes.some((episode) => episode.number === 1);
  if (dates.length === 1 && sourceStartsAtOne) {
    if (expected != null && dates[0].season !== expected) return uncertain("明确季号与首播日期指向不同分季", evidence);
    return selected(work, candidate, dates[0].season, 0, "season_premiere_date", [
      ...evidence,
      `腾讯与 Emby 第${dates[0].season}季的完整首播日期均为 ${sourceDate}`,
    ]);
  }
  if (dates.length > 1) return uncertain("多个分季的首播日期相同，需要更多分集证据", evidence);
  if (directEntity && expected != null && sourceStartsAtOne) {
    const season = seasonDetails.find((item) => item.season === expected);
    if (dateConflict(work, season)) return uncertain("明确季号与首播日期冲突", evidence);
    return selected(work, candidate, expected, 0, "explicit_season", [
      ...evidence,
      `明确的季号对应 Emby 第${expected}季`,
    ]);
  }
  const years =
    work.year == null
      ? []
      : seasonDetails.filter(
          (season) => (season.premiereYear ?? Number(smartDate(season.premiereDate)?.slice(0, 4))) === work.year,
        );
  if (
    years.length === 1 &&
    directEntity &&
    sourceStartsAtOne &&
    !dateConflict(work, years[0]) &&
    chapterCompatible(work, years[0], candidate)
  )
    return selected(work, candidate, years[0].season, 0, "season_premiere_year", [
      ...evidence,
      `仅 Emby 第${years[0].season}季在 ${work.year} 年首播`,
    ]);
  const sameEntityYear = work.year != null && candidate.year === work.year;
  if (
    candidate.seasons.length === 1 &&
    directEntity &&
    !dateConflict(
      work,
      seasonDetails.find((item) => item.season === candidate.seasons[0]),
    ) &&
    sourceStartsAtOne &&
    (sameEntityYear || (!!work.tmdbId && work.tmdbId === candidate.tmdbId)) &&
    !parseSmartTitle(work.title).chapter
  )
    return selected(work, candidate, candidate.seasons[0], 0, "single_season_identity", [
      ...evidence,
      "作品首播年份或可靠身份一致，媒体库只有一个正片分季",
    ]);
  return uncertain("疑似同一作品，但季首播与集号对应尚未充分验证", evidence);
}
