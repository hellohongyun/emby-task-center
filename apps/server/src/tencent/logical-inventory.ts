import { projectLogicalCandidate } from "./logical-inventory-project";
import { remoteFactsProve, proveAbsentSplit, splitPartAgrees } from "./logical-inventory-proof";
import type { InventoryCandidate } from "./match";
import type { SmartEpisodeEvidence, SmartMatchWork } from "./smart-match-types";
import {
  durationAgrees,
  episodeAgrees,
  sourceHalf,
  localFacts,
  sequenceEpisodeAgrees,
} from "./logical-inventory-evidence";

export interface LogicalInventoryIssue {
  season: number;
  number: number;
  status: "incomplete" | "unknown";
  reason: string;
}
export interface LogicalInventoryMapping {
  confirmedByRemote?: boolean;
  season: number;
  logicalNumber: number;
  physicalNumbers: number[];
  status: "complete" | "incomplete" | "unknown";
  evidence: string[];
}
export interface LogicalSourcePart {
  id: string;
  label: "上" | "下";
  title: string;
  subtitle?: string;
  durationSeconds?: number;
}
export type LogicalSourceEpisode = SmartEpisodeEvidence & { parts?: LogicalSourcePart[] };
export type LogicalInventoryWork = Omit<SmartMatchWork, "episodes"> & { episodes: LogicalSourceEpisode[] };
export interface LogicalInventoryProjection<T extends InventoryCandidate = InventoryCandidate> {
  candidate: T & { logicalIssues?: LogicalInventoryIssue[]; logicalMappings?: LogicalInventoryMapping[] };
  changed: boolean;
  mappings: LogicalInventoryMapping[];
  issues: LogicalInventoryIssue[];
  evidence: string[];
}
interface Fact extends SmartEpisodeEvidence {
  season: number;
}
interface Boundary {
  afterPhysical: number;
  logicalStart: number;
  shift: number;
}
const physicalOrigins = new WeakMap<InventoryCandidate, InventoryCandidate>();

/** Read-only logical projection. It never renumbers Emby or changes the persisted physical inventory. */
export function normalizeTencentLocalSeason<T extends InventoryCandidate>(
  work: LogicalInventoryWork,
  candidate: T,
): LogicalInventoryProjection<T> {
  const split = work.episodes.filter((episode) => episode.parts?.length);
  if (!split.length) return { candidate, changed: false, mappings: [], issues: [], evidence: [] };
  const origin = physicalOrigins.get(candidate);
  if (origin) return normalizeTencentLocalSeason(work, origin as T);
  const facts = localFacts(candidate),
    sources = new Map(work.episodes.map((episode) => [episode.number, episode]));
  const mappings: LogicalInventoryMapping[] = [],
    issues: LogicalInventoryIssue[] = [],
    evidence: string[] = [];
  const projected = new Map<string, number | null>();
  const addIssue = (season: number, number: number, status: "incomplete" | "unknown", reason: string) => {
    if (!issues.some((issue) => issue.season === season && issue.number === number))
      issues.push({ season, number, status, reason });
  };
  for (const season of candidate.seasons) {
    const rows = facts.filter((episode) => episode.season === season);
    const factMap = new Map<number, Fact[]>();
    for (const fact of rows) {
      const list = factMap.get(fact.number) ?? [];
      list.push(fact);
      factMap.set(fact.number, list);
    }
    const boundaries: Boundary[] = [],
      unverifiedAfter: number[] = [];
    const physicalSet = new Set(
      (candidate.remoteInventory ?? candidate.episodes)
        .filter((entry) => entry.season === season)
        .map((entry) => entry.number),
    );
    const unverifiedBoundary = (source: LogicalSourceEpisode, tail: number) => {
      unverifiedAfter.push(tail);
      for (const episode of work.episodes)
        if (episode.number > source.number)
          addIssue(season, episode.number, "unknown", "分片之后的连续编号偏移尚未得到三集标题及独立时长验证");
    };
    const establishBoundary = (source: LogicalSourceEpisode, tail: number) => {
      const anchors = [1, 2, 3].every((step) => {
        const next = sources.get(source.number + step),
          local = factMap.get(tail + step);
        return !!next && !next.parts?.length && local?.length === 1 && episodeAgrees(next, local[0]);
      });
      if (anchors) {
        const shift = tail - source.number;
        boundaries.push({ afterPhysical: tail, logicalStart: source.number + 1, shift });
        evidence.push(`第${source.number}集之后，连续三集标题与时长验证物理集号偏移 ${shift}`);
      } else {
        unverifiedBoundary(source, tail);
      }
    };
    for (const source of [...split].sort((a, b) => a.number - b.number)) {
      const previous = boundaries.filter((boundary) => boundary.logicalStart <= source.number).at(-1);
      const expected = source.number + (previous?.shift ?? 0);
      const halves = rows.filter((row) => sourceHalf(row.title ?? "")?.number === source.number);
      const upper = halves.filter((row) => sourceHalf(row.title ?? "")?.label === "上");
      const lower = halves.filter((row) => sourceHalf(row.title ?? "")?.label === "下");
      const parts = source.parts!;
      const sourceValid =
        parts.length === 2 &&
        parts.every((part) => typeof part.id === "string" && part.id.length > 0) &&
        new Set(parts.map((part) => part.id)).size === 2 &&
        parts.some((part) => part.label === "上") &&
        parts.some((part) => part.label === "下");
      if (!halves.length && !physicalSet.has(expected)) {
        const absent = sourceValid
          ? proveAbsentSplit(candidate, season, source, expected, sources, factMap)
          : undefined;
        if (absent) {
          addIssue(season, source.number, "incomplete", "完整远程快照及相邻普通集已验证该逻辑集没有入库");
          mappings.push({
            season,
            logicalNumber: source.number,
            physicalNumbers: [],
            status: "incomplete",
            confirmedByRemote: true,
            evidence: ["实际完整API无对应视频，相邻普通集标题、时长及编号关系一致"],
          });
          if (absent.hasFollowing) establishBoundary(source, absent.tail);
        } else if (
          [...physicalSet].some((number) => number != null && number > expected) &&
          [...physicalSet].some((number) => number != null && number < expected)
        ) {
          addIssue(season, source.number, "unknown", "目标编号为空，但相邻分片与普通集编号关系尚未得到完整验证");
          mappings.push({
            season,
            logicalNumber: source.number,
            physicalNumbers: [],
            status: "unknown",
            confirmedByRemote: false,
            evidence: ["未把单纯空号直接当作已证明的分片缺失"],
          });
          unverifiedBoundary(source, expected);
        }
        continue;
      }
      const pair =
        sourceValid &&
        upper.length === 1 &&
        lower.length === 1 &&
        upper[0].number + 1 === lower[0].number &&
        factMap.get(upper[0].number)?.length === 1 &&
        factMap.get(lower[0].number)?.length === 1 &&
        splitPartAgrees(
          parts.find((part) => part.label === "上")!,
          upper[0],
        ) &&
        splitPartAgrees(
          parts.find((part) => part.label === "下")!,
          lower[0],
        );
      if (!pair) {
        const full = factMap.get(expected);
        const total = parts.reduce((sum, part) => sum + (part.durationSeconds ?? 0), 0);
        if (sourceValid && !halves.length && full?.length === 1 && durationAgrees(total, full[0].durationSeconds)) {
          mappings.push({
            season,
            logicalNumber: source.number,
            physicalNumbers: [expected],
            status: "complete",
            confirmedByRemote: remoteFactsProve(candidate, season, full),
            evidence: ["单文件物理编号与完整上下片合计时长相符"],
          });
          continue;
        }
        const status =
          sourceValid &&
          halves.length === 1 &&
          splitPartAgrees(
            parts.find((part) => part.label === sourceHalf(halves[0].title ?? "")!.label)!,
            halves[0],
          )
            ? "incomplete"
            : "unknown";
        addIssue(
          season,
          source.number,
          status,
          status === "incomplete"
            ? "只确认一个半集，不能视为整集已入库"
            : "上下片身份、独立时长或本地物理编号尚未完整验证",
        );
        for (const half of halves) projected.set(`${season}:${half.number}`, null);
        if (physicalSet.has(expected)) projected.set(`${season}:${expected}`, null);
        mappings.push({
          season,
          logicalNumber: source.number,
          physicalNumbers: halves.map((half) => half.number),
          status,
          confirmedByRemote: status === "incomplete" && remoteFactsProve(candidate, season, halves),
          evidence: ["未把重复集号或单个半集当成完整正片"],
        });
        if (halves.length && sourceValid)
          establishBoundary(
            source,
            lower.length === 1 ? lower[0].number : Math.min(...halves.map((half) => half.number)) + 1,
          );
        continue;
      }
      const head = upper[0],
        tail = lower[0];
      projected.set(`${season}:${head.number}`, source.number);
      projected.set(`${season}:${tail.number}`, null);
      mappings.push({
        season,
        logicalNumber: source.number,
        physicalNumbers: [head.number, tail.number],
        status: "complete",
        confirmedByRemote: remoteFactsProve(candidate, season, [head, tail]),
        evidence: ["来源上下两个视频均明确，本地上下标记与各自时长相符"],
      });
      establishBoundary(source, tail.number);
    }
    const physical = candidate.remoteInventory ?? candidate.episodes;
    for (const episode of physical.filter((entry) => entry.season === season && entry.number != null)) {
      const number = episode.number!,
        key = `${season}:${number}`;
      if (projected.has(key)) continue;
      if (unverifiedAfter.some((after) => number > after)) {
        projected.set(key, null);
        continue;
      }
      const boundary = boundaries.filter((entry) => number > entry.afterPhysical).at(-1);
      if (!boundary) continue;
      const logical = number - boundary.shift,
        source = sources.get(logical),
        local = factMap.get(number);
      if (!source) {
        projected.set(key, logical);
        continue;
      }
      const sequenceConfirmed =
        local?.length === 1 &&
        sequenceEpisodeAgrees(
          source,
          local[0],
          sources.get(logical - 1),
          sources.get(logical + 1),
          factMap.get(number - 1),
          factMap.get(number + 1),
        );
      if (local?.length !== 1 || (!episodeAgrees(source, local[0]) && !sequenceConfirmed)) {
        projected.set(key, null);
        addIssue(season, logical, "unknown", "物理集号虽已对齐，但该集标题或时长不符，可能为不同版本");
        mappings.push({
          season,
          logicalNumber: logical,
          physicalNumbers: [number],
          status: "unknown",
          evidence: ["未将超长版或未核实版本直接计为腾讯正片"],
        });
      } else projected.set(key, logical);
    }
  }
  const copy = projectLogicalCandidate(candidate, sources, projected, mappings, issues);
  physicalOrigins.set(copy, candidate);
  return {
    candidate: copy as T & { logicalIssues: LogicalInventoryIssue[]; logicalMappings: LogicalInventoryMapping[] },
    changed: projected.size > 0 || issues.length > 0 || mappings.length > 0,
    mappings,
    issues,
    evidence,
  };
}
