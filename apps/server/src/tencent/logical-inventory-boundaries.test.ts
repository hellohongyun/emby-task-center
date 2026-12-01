import { describe, expect, it } from "vitest";
import type { InventoryCandidate } from "./match";
import { normalizeTencentLocalSeason, type LogicalInventoryWork } from "./logical-inventory";

function fixture() {
  const titles = [
    "山门风云突变",
    "剑阁初试锋芒",
    "古城风起云涌",
    "上下逻辑正片",
    "长夜暗流汹涌",
    "山河旧梦重现",
    "天地万象归一",
    "旧事尘埃落定",
  ];
  const work: LogicalInventoryWork = {
    title: "同作品",
    year: 2022,
    tmdbId: null,
    episodes: titles.map((subtitle, index) => ({
      number: index + 1,
      title: `第${index + 1}集`,
      subtitle,
      durationSeconds: 1000,
    })),
  };
  work.episodes[3] = {
    number: 4,
    title: "第4集",
    subtitle: "风云初现大战开启",
    durationSeconds: 1420,
    parts: [
      { id: "upper4", label: "上", title: "第4集（上）", subtitle: "风云初现", durationSeconds: 710 },
      { id: "lower4", label: "下", title: "第4集（下）", subtitle: "大战开启", durationSeconds: 710 },
    ],
  };
  const remote = Array.from({ length: 9 }, (_, index) => {
    const number = index + 1,
      logical = number > 5 ? number - 1 : number;
    return {
      season: 1,
      number,
      title: number === 4 ? "4（上）风云初现" : number === 5 ? "4（下）大战开启" : titles[logical - 1],
      durationSeconds: number === 4 || number === 5 ? 710 : 1000,
    };
  });
  const candidate: InventoryCandidate = {
    libraryItemId: 1,
    rootId: 1,
    rootName: "动漫",
    embyItemId: "series",
    title: "同作品",
    year: 2022,
    tmdbId: null,
    mediaType: "tv",
    contentKind: "animation",
    seasons: [1],
    aliases: [],
    valid: true,
    identityInventoryComplete: true,
    identityFetchedAt: Date.parse("2026-11-30T00:00:00Z"),
    remoteInventory: remote,
    episodes: remote.map(({ season, number }) => ({ season, number })),
    seasonDetails: [{ season: 1, episodes: remote }],
  };
  return { work, candidate };
}
describe("proven completeness and logical split absence", () => {
  it("does not use generic English episode labels as independent missing-slot anchors", () => {
    const { work, candidate } = fixture();
    work.episodes.forEach((episode) => {
      if (!episode.parts) {
        episode.subtitle = undefined;
        episode.title = `EP${episode.number}`;
      }
    });
    candidate.remoteInventory = candidate
      .remoteInventory!.filter((episode) => episode.number !== 4 && episode.number !== 5)
      .map((episode) => ({ ...episode, title: `EP${episode.number}` }));
    const result = normalizeTencentLocalSeason(work, candidate);
    expect(result.mappings.find((mapping) => mapping.logicalNumber === 4)).toMatchObject({
      status: "unknown",
      confirmedByRemote: false,
    });
  });
  it("recognizes actual split subtitles after ordinary physical SxxExx and logical episode prefixes", () => {
    const { work, candidate } = fixture();
    candidate.remoteInventory![3].title = "S01E4 - 第4集（上）风云初现";
    candidate.remoteInventory![4].title = "S01E5 - 第4集（下）大战开启";
    const result = normalizeTencentLocalSeason(work, candidate);
    expect(result.mappings.find((mapping) => mapping.logicalNumber === 4)).toMatchObject({
      status: "complete",
      confirmedByRemote: true,
    });
  });
  it("marks a single actual remote half incomplete and explicitly records the remote proof", () => {
    const { work, candidate } = fixture();
    candidate.remoteInventory = candidate.remoteInventory!.filter((episode) => episode.number !== 5);
    const result = normalizeTencentLocalSeason(work, candidate);
    expect(result.mappings.find((mapping) => mapping.logicalNumber === 4)).toMatchObject({
      status: "incomplete",
      confirmedByRemote: true,
      physicalNumbers: [4],
    });
    expect(result.candidate.episodes.some((episode) => episode.number === 4)).toBe(false);
  });
  it("does not attribute remote proof to metadata-only halves or an incomplete API response", () => {
    const { work, candidate } = fixture();
    candidate.identityInventoryComplete = false;
    expect(
      normalizeTencentLocalSeason(work, candidate).mappings.find((mapping) => mapping.logicalNumber === 4)
        ?.confirmedByRemote,
    ).toBe(false);
    candidate.identityInventoryComplete = true;
    candidate.remoteInventory = candidate
      .remoteInventory!.filter((episode) => episode.number !== 5)
      .map(({ season, number }) => ({ season, number }));
    candidate.seasonDetails![0].episodes = candidate.seasonDetails![0].episodes!.filter(
      (episode) => episode.number !== 5,
    );
    expect(
      normalizeTencentLocalSeason(work, candidate).mappings.find((mapping) => mapping.logicalNumber === 4),
    ).toMatchObject({ status: "incomplete", confirmedByRemote: false });
  });
  it("proves both reserved physical halves absent and preserves the independently verified later shift", () => {
    const { work, candidate } = fixture();
    candidate.remoteInventory = candidate.remoteInventory!.filter(
      (episode) => episode.number !== 4 && episode.number !== 5,
    );
    const result = normalizeTencentLocalSeason(work, candidate);
    expect(result.mappings.find((mapping) => mapping.logicalNumber === 4)).toMatchObject({
      status: "incomplete",
      confirmedByRemote: true,
      physicalNumbers: [],
    });
    expect(result.issues).toEqual([expect.objectContaining({ season: 1, number: 4, status: "incomplete" })]);
    expect(result.candidate.remoteInventory?.map((episode) => episode.number)).toEqual([1, 2, 3, 5, 6, 7, 8]);
  });
  it("distinguishes a missing combined single-file slot from two missing reserved half slots", () => {
    const { work, candidate } = fixture();
    candidate.remoteInventory = candidate
      .remoteInventory!.filter((episode) => episode.number !== 4 && episode.number !== 5)
      .map((episode) => ({ ...episode, number: episode.number > 5 ? episode.number - 1 : episode.number }));
    const result = normalizeTencentLocalSeason(work, candidate);
    expect(result.mappings.find((mapping) => mapping.logicalNumber === 4)).toMatchObject({
      status: "incomplete",
      confirmedByRemote: true,
    });
    expect(result.candidate.remoteInventory?.map((episode) => episode.number)).toEqual([1, 2, 3, 5, 6, 7, 8]);
  });
  it("does not claim a vacant number as missing or later physical numbers as complete without numbering anchors", () => {
    const { work, candidate } = fixture();
    candidate.remoteInventory = candidate
      .remoteInventory!.filter((episode) => episode.number !== 4 && episode.number !== 5)
      .map((episode) => (episode.number > 5 ? { ...episode, title: undefined } : episode));
    const result = normalizeTencentLocalSeason(work, candidate);
    expect(result.mappings.find((mapping) => mapping.logicalNumber === 4)).toMatchObject({
      status: "unknown",
      confirmedByRemote: false,
    });
    expect(result.candidate.remoteInventory?.map((episode) => episode.number)).toEqual([1, 2, 3]);
  });
  it("proves a genuinely absent final split episode from three preceding ordinary titles and a complete remote end", () => {
    const { work, candidate } = fixture();
    work.episodes = work.episodes.slice(0, 4);
    candidate.remoteInventory = candidate.remoteInventory!.slice(0, 3);
    const result = normalizeTencentLocalSeason(work, candidate);
    expect(result.mappings.find((mapping) => mapping.logicalNumber === 4)).toMatchObject({
      status: "incomplete",
      confirmedByRemote: true,
      physicalNumbers: [],
    });
  });
  it("does not prove another season's identically numbered halves using only runtime coincidence", () => {
    const { work, candidate } = fixture();
    candidate.seasons = [1, 2];
    candidate.remoteInventory!.push(
      { season: 2, number: 4, title: "4（上）其他世界冒险", durationSeconds: 710 },
      { season: 2, number: 5, title: "4（下）另一段剧情", durationSeconds: 710 },
    );
    const result = normalizeTencentLocalSeason(work, candidate);
    expect(result.mappings.find((mapping) => mapping.season === 1 && mapping.logicalNumber === 4)).toMatchObject({
      status: "complete",
      confirmedByRemote: true,
    });
    expect(result.mappings.find((mapping) => mapping.season === 2 && mapping.logicalNumber === 4)).toMatchObject({
      status: "unknown",
      confirmedByRemote: false,
    });
  });
});
