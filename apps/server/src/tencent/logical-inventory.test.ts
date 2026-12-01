import { describe, expect, it } from "vitest";
import type { InventoryCandidate } from "./match";
import { normalizeTencentLocalSeason, type LogicalInventoryWork } from "./logical-inventory";

const story: Record<number, string> = {
  241: "领悟大须弥锤",
  242: "凶兽之王现身",
  243: "杀戮之都决战",
  261: "海神首战千仞雪",
  262: "唐三决战千仞雪",
  263: "结局丨双神决战",
};
function setup() {
  const work: LogicalInventoryWork = {
    title: "动漫",
    year: 2018,
    tmdbId: null,
    episodes: Array.from({ length: 263 }, (_, index) => ({
      number: index + 1,
      title: `第${index + 1}集`,
      subtitle: story[index + 1] ?? `正片故事第${index + 1}章`,
      durationSeconds: index + 1 === 263 ? 2099 : 969,
    })),
  };
  work.episodes[239] = {
    number: 240,
    title: "第240集",
    subtitle: "七杀真身海神传承",
    durationSeconds: 2038,
    parts: [
      { id: "upper240", label: "上", title: "第240集（上）", subtitle: "七杀真身", durationSeconds: 1063 },
      { id: "lower240", label: "下", title: "第240集（下）", subtitle: "海神传承", durationSeconds: 975 },
    ],
  };
  const facts = Array.from({ length: 264 }, (_, index) => {
    const number = index + 1,
      logical = number > 241 ? number - 1 : number;
    return {
      season: 1,
      number,
      title:
        number === 240
          ? "240（上）七杀真身"
          : number === 241
            ? "240（下）海神传承"
            : number === 264
              ? "结局 | 双神之战"
              : `第${number}集 ${story[logical] ?? `正片故事第${logical}章`}`,
      durationSeconds: number === 240 ? 1063 : number === 241 ? 975 : number === 264 ? 7351 : 969,
      embyItemId: `physical-${number}`,
    };
  });
  const candidate: InventoryCandidate = {
    libraryItemId: 1,
    rootId: 1,
    embyItemId: "series1",
    title: "动漫",
    year: 2018,
    tmdbId: null,
    mediaType: "tv",
    rootName: "动漫",
    seasons: [1],
    aliases: [],
    valid: true,
    episodes: facts.map(({ season, number }) => ({ season, number })),
    remoteInventory: facts,
    seasonDetails: [{ season: 1, episodes: facts.map(({ season: _season, ...episode }) => episode) }],
  };
  return { work, candidate };
}

describe("physical split files to logical Tencent inventory", () => {
  it("accepts a wording variation inside a verified numbering run only with matching duration and both neighboring anchors", () => {
    const { work, candidate } = setup();
    candidate.remoteInventory!.find((episode) => episode.number === 245)!.title = "完全不同的地方译名";
    const result = normalizeTencentLocalSeason(work, candidate);
    expect(result.candidate.episodes.some((episode) => episode.number === 244)).toBe(true);
    candidate.remoteInventory!.find((episode) => episode.number === 245)!.durationSeconds = 7351;
    expect(normalizeTencentLocalSeason(work, candidate).issues.some((issue) => issue.number === 244)).toBe(true);
  });
  it("keeps normalization idempotent without clearing a pending alternate-version issue", () => {
    const { work, candidate } = setup();
    const once = normalizeTencentLocalSeason(work, candidate),
      twice = normalizeTencentLocalSeason(work, once.candidate);
    expect(twice.issues).toEqual(once.issues);
    expect(twice.candidate.episodes).toEqual(once.candidate.episodes);
  });
  it("marks metadata-only projections as previews until remote file facts are refreshed", () => {
    const { work, candidate } = setup();
    candidate.remoteInventory = candidate.remoteInventory!.map(({ season, number }) => ({ season, number }));
    const projection = normalizeTencentLocalSeason(work, candidate);
    expect(projection.mappings.find((mapping) => mapping.logicalNumber === 240)?.confirmedByRemote).toBe(false);
  });
  it("merges proven upper/lower files, verifies the three-title shift and isolates a long alternate ending", () => {
    const { work, candidate } = setup();
    const before = structuredClone(candidate);
    const projection = normalizeTencentLocalSeason(work, candidate);
    expect(candidate).toEqual(before);
    expect(projection.mappings).toContainEqual(
      expect.objectContaining({ season: 1, logicalNumber: 240, physicalNumbers: [240, 241], status: "complete" }),
    );
    expect(projection.candidate.episodes.map((episode) => episode.number)).toEqual(
      Array.from({ length: 262 }, (_, index) => index + 1),
    );
    expect(projection.candidate.remoteInventory?.find((episode) => episode.number === 240)?.durationSeconds).toBe(2038);
    expect(
      projection.candidate.seasonDetails?.[0].episodes?.find((episode) => episode.number === 240)?.durationSeconds,
    ).toBe(2038);
    expect(projection.issues).toEqual([expect.objectContaining({ season: 1, number: 263, status: "unknown" })]);
    expect(projection.evidence.join(" ")).toContain("连续三集");
  });
  it("does not change ordinary works without source parts", () => {
    const { work, candidate } = setup();
    work.episodes[239] = { ...work.episodes[239], parts: undefined };
    const projection = normalizeTencentLocalSeason(work, candidate);
    expect(projection.candidate).toBe(candidate);
    expect(projection.changed).toBe(false);
    expect(projection.issues).toEqual([]);
  });
  it("does not count one available half as a full episode, while preserving a separately verified later shift", () => {
    const { work, candidate } = setup();
    candidate.episodes = candidate.episodes.filter((episode) => episode.number !== 241);
    candidate.remoteInventory = candidate.remoteInventory!.filter((episode) => episode.number !== 241);
    const projection = normalizeTencentLocalSeason(work, candidate);
    expect(projection.issues).toContainEqual(expect.objectContaining({ season: 1, number: 240, status: "incomplete" }));
    expect(projection.candidate.episodes.some((episode) => episode.number === 240)).toBe(false);
    expect(projection.candidate.episodes.some((episode) => episode.number === 241)).toBe(true);
  });
  it("does not infer a whole episode by adding duplicate upper parts", () => {
    const { work, candidate } = setup();
    candidate.remoteInventory![240] = {
      ...candidate.remoteInventory![240],
      title: "240（上）另一版本",
      durationSeconds: 1063,
    };
    const projection = normalizeTencentLocalSeason(work, candidate);
    expect(projection.mappings.find((mapping) => mapping.logicalNumber === 240)?.status).toBe("unknown");
    expect(projection.candidate.episodes.some((episode) => episode.number === 240)).toBe(false);
  });
  it("does not count repeated physical IndexNumber entries as two independently verified halves", () => {
    const { work, candidate } = setup();
    candidate.remoteInventory![240] = { ...candidate.remoteInventory![240], number: 240 };
    const projection = normalizeTencentLocalSeason(work, candidate);
    expect(projection.mappings.find((mapping) => mapping.logicalNumber === 240)?.status).toBe("unknown");
  });
  it("does not apply the subsequent offset without three consecutive title-and-duration anchors", () => {
    const { work, candidate } = setup();
    candidate.remoteInventory![243] = { ...candidate.remoteInventory![243], durationSeconds: 90 };
    const projection = normalizeTencentLocalSeason(work, candidate);
    expect(projection.mappings.find((mapping) => mapping.logicalNumber === 240)?.status).toBe("complete");
    expect(projection.issues).toContainEqual(expect.objectContaining({ number: 241, status: "unknown" }));
    expect(projection.candidate.episodes.some((episode) => episode.number === 241)).toBe(false);
  });
  it("confirms a single full file whose duration equals both source halves without requiring future episodes", () => {
    const { work, candidate } = setup();
    work.episodes = work.episodes.slice(0, 240);
    candidate.remoteInventory = candidate.remoteInventory!.slice(0, 240);
    candidate.remoteInventory[239] = { ...candidate.remoteInventory[239], title: "第240集", durationSeconds: 2038 };
    candidate.episodes = candidate.episodes.slice(0, 240);
    const projection = normalizeTencentLocalSeason(work, candidate);
    expect(projection.issues).toEqual([]);
    expect(projection.mappings).toContainEqual(
      expect.objectContaining({ logicalNumber: 240, physicalNumbers: [240], status: "complete" }),
    );
  });
  it("does not contaminate unrelated seasons that have no file at the split boundary", () => {
    const { work, candidate } = setup();
    candidate.seasons = [1, 2];
    candidate.seasonDetails!.push({ season: 2, episodes: [{ number: 1, title: "其他季首集", durationSeconds: 900 }] });
    candidate.remoteInventory!.push({ season: 2, number: 1, title: "其他季首集", durationSeconds: 900 });
    candidate.episodes.push({ season: 2, number: 1 });
    const projection = normalizeTencentLocalSeason(work, candidate);
    expect(projection.issues.some((issue) => issue.season === 2)).toBe(false);
    expect(projection.candidate.episodes).toContainEqual({ season: 2, number: 1 });
  });
  it("does not invent a missing file from metadata episodes absent in physical inventory", () => {
    const { work, candidate } = setup();
    candidate.remoteInventory = candidate.remoteInventory!.filter((episode) => episode.number !== 244);
    candidate.episodes = candidate.episodes.filter((episode) => episode.number !== 244);
    const projection = normalizeTencentLocalSeason(work, candidate);
    expect(projection.issues.some((issue) => issue.number === 243)).toBe(true);
    expect(projection.candidate.episodes.some((episode) => episode.number === 243)).toBe(false);
  });
});
