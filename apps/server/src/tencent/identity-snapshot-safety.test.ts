import { expect, it } from "vitest";
import type { EmbyClient } from "../integrations/emby-client";
import { createEmbyLibraryReader } from "../integrations/emby-library-reader";
import { createTencentIdentityProvider } from "./identity-provider";
import type { InventoryCandidate } from "./match";

const candidate: InventoryCandidate = {
  libraryItemId: 1,
  rootId: 1,
  rootName: "动漫",
  embyItemId: "series1",
  title: "测试动画",
  year: 2026,
  tmdbId: null,
  aliases: [],
  seasons: [1],
  episodes: [],
  valid: true,
};
const numbered = {
  Id: "episode1",
  Name: "故事一",
  Type: "Episode",
  SeriesId: "series1",
  ParentIndexNumber: 1,
  IndexNumber: 1,
  PremiereDate: "2026-01-01",
  RunTimeTicks: 1200 * 10_000_000,
};
const read = async (items: object[]) => {
  const reader = createEmbyLibraryReader(async () => ({ Items: items, TotalRecordCount: items.length }));
  const emby = { configured: true, ...reader } as unknown as EmbyClient;
  return createTencentIdentityProvider(emby)(candidate, new AbortController().signal);
};

it("does not certify an absent season when a real Emby episode has no assigned season", async () => {
  const result = await read([numbered, { ...numbered, Id: "unknown-season", ParentIndexNumber: null, IndexNumber: 2 }]);
  expect(result.inventoryComplete).toBe(false);
  expect(result.inventory).toEqual([expect.objectContaining({ season: 1, number: 1 })]);
  expect(result.warnings).toContain("部分 Emby 分集缺少明确季号，暂不判断完整库存缺失");
  expect(result.seasons[0].premiereDate).toBe("2026-01-01");
});
it("keeps legitimate specials and episode zero outside numbered-main inventory without invalid cache rows", async () => {
  const result = await read([
    numbered,
    { ...numbered, Id: "zero", IndexNumber: 0 },
    { ...numbered, Id: "special", ParentIndexNumber: 0, IndexNumber: null },
  ]);
  expect(result.inventoryComplete).toBe(true);
  expect(result.inventory?.map((episode) => [episode.season, episode.number])).toEqual([[1, 1]]);
});
