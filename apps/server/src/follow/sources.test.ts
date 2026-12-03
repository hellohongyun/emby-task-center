import { describe, expect, it, vi } from "vitest";
import { createFollowSources, createFollowTmdbCache, type FollowSourcesOptions } from "./sources";
import { sourcePathIds } from "./source-values";

function selected(itemId: string, type = "Series", name = "测试作品") {
  return { itemId, type, name, year: 2022, imageTag: null };
}

function show(id: string, properties: Record<string, unknown> = {}) {
  return { Id: id, Type: "Series", Name: "测试作品", ProductionYear: 2022, ...properties };
}

function episode(id: string, series: string, properties: Record<string, unknown> = {}) {
  return {
    Id: id,
    SeriesId: series,
    Type: "Episode",
    Name: "首集",
    IndexNumber: 1,
    ParentIndexNumber: 1,
    ...properties,
  };
}

function work(id: number) {
  return {
    id,
    name: "测试作品",
    original_name: "Test Work",
    overview: "多季作品介绍",
    poster_path: "/poster.jpg",
    first_air_date: "2022-04-03",
    status: "Returning Series",
    seasons: [
      { season_number: 0, episode_count: 2, air_date: null, name: "特别篇" },
      { season_number: 1, episode_count: 1, air_date: "2022-04-03", name: "第一季" },
      { season_number: 2, episode_count: 1, air_date: "2026-12-01", name: "第二季" },
    ],
  };
}

function season(number: number) {
  return {
    season_number: number,
    episodes: [{ season_number: number, episode_number: 1, name: "首集", air_date: "2022-04-03" }],
  };
}

function items(...content: unknown[]) {
  return Response.json({ Items: content, TotalRecordCount: content.length });
}

function fixture(
  response: (url: URL) => Response | Promise<Response>,
  options: Pick<FollowSourcesOptions, "tmdbCache" | "tmdbToken"> = {},
) {
  const fetchImpl = vi.fn<typeof fetch>(async (input) => response(new URL(String(input))));
  const sources = createFollowSources({
    embyBaseUrl: "https://emby.test",
    embyApiKey: "server-fixture",
    tmdbToken: "metadata-fixture",
    fetchImpl,
    ...options,
  });
  return { sources, fetchImpl };
}

describe("follow source snapshots", () => {
  it("reads URL path annotations only and ignores malformed remote paths", () => {
    expect(sourcePathIds("https://media.test/%7Btmdb-42%7D/show.strm?secret={tmdb-43}")).toEqual([42]);
    expect(sourcePathIds("https://%invalid")).toEqual([]);
    expect(sourcePathIds("D:\\shows\\Show {tmdb-42}.strm")).toEqual([42]);
  });

  it("groups selected split seasons using directory and provider IDs and reads each catalog once", async () => {
    const { sources, fetchImpl } = fixture((url) => {
      const id = url.searchParams.get("Ids");
      const parent = url.searchParams.get("ParentId");
      if (id === "first")
        return items(show(id, { Path: "R:\\Shows\\测试作品 {tmdb-42}\\Season 01", ProviderIds: { Tmdb: "42" } }));
      if (id === "second")
        return items(show(id, { Name: "测试作品 第二季", Path: "/shows/测试作品 [tmdbid=42]/Season 02" }));
      if (parent === "first")
        return items(
          episode("episode1", parent, { IndexNumberEnd: 2 }),
          episode("missing", parent, { IsMissing: true }),
        );
      if (parent === "second") return items(episode("episode2", parent));
      if (url.pathname === "/3/tv/42") return Response.json(work(42));
      if (url.pathname === "/3/tv/42/season/1") return Response.json(season(1));
      if (url.pathname === "/3/tv/42/season/2") return Response.json(season(2));
      throw new Error(String(url));
    });

    const groups = await sources.load([selected("first"), selected("second")]);
    expect(groups).toHaveLength(1);
    const group = groups[0]!;
    expect(group).toMatchObject({
      tmdbId: 42,
      itemIds: ["first", "second"],
      title: "测试作品",
      overview: "多季作品介绍",
      status: "Returning Series",
      issue: null,
      seasons: [
        { seasonNumber: 1, complete: true },
        { seasonNumber: 2, complete: true },
      ],
    });
    expect(group.series[0]?.episodes).toMatchObject([{ number: 1, endNumber: 2 }]);
    expect(fetchImpl.mock.calls.map(([input]) => new URL(String(input)).pathname).sort()).toEqual([
      "/3/tv/42",
      "/3/tv/42/season/1",
      "/3/tv/42/season/2",
      "/emby/Items",
      "/emby/Items",
      "/emby/Items",
      "/emby/Items",
    ]);
  });

  it("records conflicting IDs until an explicit override verifies the typed work", async () => {
    const { sources, fetchImpl } = fixture((url) => {
      if (url.hostname === "emby.test")
        return items({
          Id: "film",
          Type: "Movie",
          Name: "同名作品",
          Path: "/film/同名作品 {tmdb-43}.mkv",
          ProviderIds: { Tmdb: "44" },
        });
      if (url.pathname === "/3/movie/43") return Response.json({ id: 43, title: "同名作品" });
      throw new Error(String(url));
    });
    expect(await sources.load([selected("film", "Movie")])).toMatchObject([{ tmdbId: null, issue: "conflict" }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await sources.load([selected("film", "Movie")], { identityOverrides: { film: 43 } })).toMatchObject([
      { tmdbId: 43, issue: null, mediaType: "movie" },
    ]);
  });

  it("recognizes a uniform episode-path ID with series title evidence and rejects foreign episode inventory", async () => {
    const { sources } = fixture((url) => {
      const id = url.searchParams.get("Ids");
      const parent = url.searchParams.get("ParentId");
      if (id === "files") return items(show(id, { Name: "测试作品 第二季" }));
      if (id === "invalid") return items(show(id, { ProviderIds: { Tmdb: "42" } }));
      if (parent === "files")
        return items(episode("01", parent, { Path: "/tv/Season 02/测试作品.S02E01.%7Btmdb-42%7D.strm" }));
      if (parent === "invalid") return items(episode("should-not-count", "unselected"));
      if (url.pathname === "/3/tv/42") return Response.json(work(42));
      if (url.pathname === "/3/tv/42/season/1") return Response.json(season(1));
      if (url.pathname === "/3/tv/42/season/2") return new Response(null, { status: 503 });
      throw new Error(String(url));
    });
    expect(await sources.load([selected("files"), selected("invalid")])).toMatchObject([
      {
        tmdbId: 42,
        issue: "emby_unavailable",
        series: [{ itemId: "files" }, { itemId: "invalid", complete: false, episodes: [] }],
        seasons: [{ complete: true }, { complete: false }],
      },
    ]);
  });

  it("uses exact unique same-year candidates only and rejects partial search pages", async () => {
    const { sources } = fixture((url) => {
      const id = url.searchParams.get("Ids");
      const parent = url.searchParams.get("ParentId");
      if (id === "exact") return items(show(id));
      if (id === "partial") return items(show(id, { Name: "另一个标题" }));
      if (parent) return items(episode("episode", parent));
      if (url.pathname === "/3/search/tv") {
        return Response.json({
          total_pages: url.searchParams.get("query") === "测试作品" ? 1 : 2,
          results: [work(42), { ...work(43), first_air_date: "2021-04-02" }],
        });
      }
      if (url.pathname === "/3/tv/42") return Response.json(work(42));
      if (url.pathname === "/3/tv/42/season/1") return Response.json(season(1));
      if (url.pathname === "/3/tv/42/season/2") return Response.json(season(2));
      throw new Error(String(url));
    });
    expect(await sources.load([selected("exact"), selected("partial")])).toMatchObject([
      { tmdbId: 42, issue: null },
      { tmdbId: null, issue: "conflict" },
    ]);
  });

  it("keeps paged inventory complete and marks a short TMDB catalog unverified", async () => {
    const { sources } = fixture((url) => {
      const id = url.searchParams.get("Ids");
      const parent = url.searchParams.get("ParentId");
      if (id) return items(show(id, { ProviderIds: { Tmdb: "42" } }));
      if (parent) {
        const start = Number(url.searchParams.get("StartIndex"));
        return Response.json({
          StartIndex: start,
          TotalRecordCount: 2,
          Items: [episode(String(start), parent, { IndexNumber: start + 1 })],
        });
      }
      if (url.pathname === "/3/tv/42") {
        const detail = work(42);
        return Response.json({ ...detail, seasons: [{ ...detail.seasons[1], episode_count: 2 }] });
      }
      if (url.pathname === "/3/tv/42/season/1") return Response.json(season(1));
      throw new Error(String(url));
    });
    expect(await sources.load([selected("paged")])).toMatchObject([
      {
        issue: "tmdb_unavailable",
        series: [{ episodes: [{ number: 1 }, { number: 2 }] }],
        seasons: [{ complete: false, episodes: [{ number: 1 }] }],
      },
    ]);
  });

  it("reuses successful catalogs across libraries, retries failures and expires each token scope", async () => {
    let clock = 0;
    let availability = false;
    const tmdbCache = createFollowTmdbCache({ now: () => clock, ttlMs: 100 });
    const tmdbReads: string[] = [];
    function response(url: URL) {
      const id = url.searchParams.get("Ids");
      const parent = url.searchParams.get("ParentId");
      if (id) return items(show(id, { ProviderIds: { Tmdb: "42" } }));
      if (parent) return items(episode("episode", parent));
      tmdbReads.push(url.pathname);
      if (url.pathname === "/3/tv/42") return Response.json(work(42));
      if (url.pathname === "/3/tv/42/season/1") return Response.json(season(1));
      if (url.pathname === "/3/tv/42/season/2")
        return availability ? Response.json(season(2)) : new Response(null, { status: 503 });
      throw new Error(String(url));
    }
    const { sources, fetchImpl } = fixture(response, { tmdbCache });
    expect(await sources.load([selected("first")])).toMatchObject([{ issue: "tmdb_unavailable" }]);
    availability = true;
    expect(await sources.load([selected("second")])).toMatchObject([{ issue: null }]);
    expect(tmdbReads).toEqual(["/3/tv/42", "/3/tv/42/season/1", "/3/tv/42/season/2", "/3/tv/42/season/2"]);
    expect(fetchImpl.mock.calls.filter(([input]) => String(input).includes("emby.test"))).toHaveLength(4);

    const secondToken = fixture(response, { tmdbCache, tmdbToken: "other-token" });
    await secondToken.sources.load([selected("third")]);
    expect(tmdbReads).toHaveLength(7);
    clock = 101;
    await sources.load([selected("first")]);
    expect(tmdbReads).toHaveLength(10);
    tmdbCache.clear();
    await sources.load([selected("first")]);
    expect(tmdbReads).toHaveLength(13);
  });

  it("aborts active upstream requests and rejects instead of publishing unavailable results", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>(async (_input, options) => {
      const signal = options?.signal;
      if (!signal) throw new Error("Expected a cancellation signal");
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const sources = createFollowSources({
      embyBaseUrl: "https://emby.test",
      embyApiKey: "server-fixture",
      fetchImpl,
    });
    const pending = sources.load([selected("first")], { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
