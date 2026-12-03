import { describe, expect, it, vi } from "vitest";
import { createFollowEmbySource } from "./emby-source";
import { createFollowInspector } from "./inspect";

const item = { itemId: "selected", name: "测试剧", type: "Series", year: 2022, imageTag: null };
const series = { Id: item.itemId, Name: item.name, Type: "Series", ProviderIds: { Tmdb: "42" } };
const valid = { Id: "episode1", Type: "Episode", SeriesId: item.itemId, ParentIndexNumber: 1, IndexNumber: 1 };
const foreign = { ...valid, Id: "foreign", SeriesId: "different-series", IndexNumber: 2 };
const embyItems = (...rows: unknown[]) => Response.json({ Items: rows, TotalRecordCount: rows.length });
const connection = { embyBaseUrl: "https://emby.test", embyApiKey: "test-key", tmdbToken: "test-token" };

describe("follow preserves authoritative data when only part of the check succeeds", () => {
  it("keeps verified Emby episodes while leaving conflicting Series IDs out of the inventory", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (request) =>
      new URL(String(request)).searchParams.has("Ids") ? embyItems(series) : embyItems(valid, foreign),
    );
    const source = await createFollowEmbySource({ ...connection, fetchImpl })(item, "Series");
    expect(source.series).toMatchObject({ complete: false, episodes: [{ seasonNumber: 1, number: 1 }] });
    expect(source.series?.episodes).toHaveLength(1);
    expect(source.episodePathsAgree).toBe(false);
  });

  it("accepts related episodes returned for the selected series only after independent TMDB verification", async () => {
    const marked = { ...foreign, IndexNumber: 2, Path: "/other-root/测试剧 {tmdb-42}/S01E02.strm" };
    const fetchImpl = vi.fn<typeof fetch>(async (request) => {
      const url = new URL(String(request));
      if (url.searchParams.get("Ids") === item.itemId) return embyItems(series);
      if (url.searchParams.get("Ids") === "different-series")
        return embyItems({ Id: "different-series", Type: "Series", ProviderIds: { Tmdb: "42" } });
      if (url.searchParams.get("ParentId") === item.itemId) return embyItems(valid, marked);
      throw new Error("unexpected inventory request");
    });
    const source = await createFollowEmbySource({ ...connection, fetchImpl })(item, "Series");
    expect(source.series?.complete).not.toBe(false);
    expect(source.series?.episodes.map(({ number }) => number)).toEqual([1, 2]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("leaves a cross-series result for rechecking when its file marker and owner's TMDB ID conflict", async () => {
    const marked = { ...foreign, Path: "/other-root/测试剧 {tmdb-42}/S01E02.strm" };
    const fetchImpl = vi.fn<typeof fetch>(async (request) => {
      const id = new URL(String(request)).searchParams.get("Ids");
      if (id === item.itemId) return embyItems(series);
      if (id === "different-series")
        return embyItems({ Id: "different-series", Type: "Series", ProviderIds: { Tmdb: "67" } });
      return embyItems(valid, marked);
    });
    const source = await createFollowEmbySource({ ...connection, fetchImpl })(item, "Series");
    expect(source.series?.complete).toBe(false);
    expect(source.series?.episodes.map(({ number }) => number)).toEqual([1]);
  });

  it("shows a detected TMDB ID when its catalog is unavailable without counting a gap", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (request) => {
      const url = new URL(String(request));
      if (url.hostname !== "emby.test") return new Response(null, { status: 503 });
      return url.searchParams.has("Ids") ? embyItems(series) : embyItems(valid);
    });
    const inspect = createFollowInspector(() => ({ ...connection, fetchImpl }));
    const result = await inspect({
      items: [item],
      overrides: { identity: {}, seasons: {} },
      now: new Date("2026-12-02T12:00:00Z"),
      signal: new AbortController().signal,
      forceCatalog: false,
    });
    expect(result).toMatchObject({
      unavailable: true,
      retrySoon: true,
      failureReason: expect.stringContaining("暂时无法读取 TMDB 资料"),
      works: [{ detectedTmdbId: 42, tmdbId: null, match: "pending", seasons: [] }],
    });
  });
});
