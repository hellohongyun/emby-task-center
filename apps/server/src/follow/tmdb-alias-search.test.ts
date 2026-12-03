import { describe, expect, it, vi } from "vitest";
import { createFollowTmdbSource } from "./tmdb-source";

function tv(id: number, name: string, date = "2022-05-01", original = name, fields: Record<string, unknown> = {}) {
  return {
    id,
    name,
    original_name: original,
    first_air_date: date,
    seasons: [{ season_number: 1, name: "Season 1", episode_count: 2, air_date: date }],
    ...fields,
  };
}

function detailsFixture(reply: (url: URL) => unknown) {
  const fetchImpl = vi.fn<typeof fetch>(async (input) => Response.json(reply(new URL(String(input)))));
  return { fetchImpl, tmdb: createFollowTmdbSource({ tmdbToken: "test-token", fetchImpl }) };
}

function payload(...results: unknown[]) {
  return { total_pages: 1, results };
}

function episode(season: number, number: number, name: string, airDate: string) {
  return { season_number: season, episode_number: number, name, air_date: airDate };
}

describe("follow TMDB alias search", () => {
  it("verifies exact aliases from TV and movie appendices instead of trusting search order", async () => {
    const movie = { id: 50, title: "Original Film", original_title: "Original Film", release_date: "2022-05-01" };
    const { tmdb, fetchImpl } = detailsFixture((url) => {
      if (url.pathname === "/3/search/tv") return payload(tv(9, "Other"), tv(42, "Main Title"));
      if (url.pathname === "/3/tv/9")
        return tv(9, "Other", "2022-05-01", "Other", { alternative_titles: { results: [{ title: "另一部" }] } });
      if (url.pathname === "/3/tv/42")
        return tv(42, "Main Title", "2022-05-01", "Main Title", {
          alternative_titles: { results: [{ title: "真實別名" }, { title: " 真實別名 " }, { title: " " }] },
        });
      if (url.pathname === "/3/search/movie") return payload(movie);
      if (url.pathname === "/3/movie/50") return { ...movie, alternative_titles: { titles: [{ title: "電影譯名" }] } };
      throw new Error(`Unexpected TMDB path ${url.pathname}`);
    });
    expect(await tmdb.search("tv", ["真實別名"], 2022)).toEqual({ id: 42, ambiguous: false });
    expect(await tmdb.search("movie", ["電影譯名"], 2022)).toEqual({ id: 50, ambiguous: false });
    expect(await tmdb.details("tv", 42)).toMatchObject({ aliases: ["真實別名"], firstAirDate: "2022-05-01" });
    const detailUrls = fetchImpl.mock.calls
      .map(([request]) => new URL(String(request)))
      .filter((url) => !url.pathname.includes("/search/"));
    expect(detailUrls.every((url) => url.searchParams.get("append_to_response") === "alternative_titles")).toBe(true);
  });

  it("keeps identical same-year aliases pending without unique premiere or original-title evidence", async () => {
    const entries = [tv(100, "First", "2022-05-01", "Original A"), tv(101, "Second", "2022-09-09", "Original B")];
    const { tmdb } = detailsFixture((url) => {
      if (url.pathname === "/3/search/tv") return payload(...entries);
      const entry = entries.find((candidate) => url.pathname.endsWith(`/${candidate.id}`));
      return { ...entry, alternative_titles: { results: [{ title: "共用別名" }] } };
    });
    expect(await tmdb.search("tv", ["共用別名"], 2022)).toEqual({ id: null, ambiguous: true });
    expect(await tmdb.search("tv", ["共用別名"], 2022, { firstAirDate: "2022-09-09" })).toEqual({
      id: 101,
      ambiguous: false,
    });
    expect(
      await tmdb.search("tv", ["共用別名"], 2022, { firstAirDate: "2022-09-09", originalTitle: "Original A" }),
    ).toEqual({ id: null, ambiguous: true });
  });

  it("uses a stripped seasonal title for discovery only, and checks two dated anchors in the selected catalog", async () => {
    const parent = tv(20, "远山", "2021-04-01", "远山", {
      seasons: [
        { season_number: 1, name: "第一季", episode_count: 1, air_date: "2021-04-01" },
        { season_number: 2, name: "第二季", episode_count: 2, air_date: "2022-05-01" },
      ],
    });
    const { tmdb, fetchImpl } = detailsFixture((url) => {
      if (url.pathname === "/3/search/tv") return url.searchParams.has("year") ? payload(parent) : payload();
      if (url.pathname === "/3/tv/20") return parent;
      if (url.pathname === "/3/tv/20/season/2")
        return {
          season_number: 2,
          episodes: [episode(2, 1, "重入长夜", "2022-05-01"), episode(2, 2, "初见群山", "2022-05-08")],
        };
      throw new Error(`Unexpected TMDB path ${url.pathname}`);
    });
    expect(await tmdb.search("tv", ["远山 第二季", "远山"], 2022)).toEqual({ id: null, ambiguous: false });
    expect(fetchImpl.mock.calls.map(([request]) => new URL(String(request)).searchParams.get("query"))).toEqual([
      "远山 第二季",
    ]);
    expect(
      await tmdb.search("tv", ["远山 第2季", "远山"], 2022, {
        episodes: [
          { name: "重入长夜", airDate: "2022-05-01" },
          { name: "初见群山", airDate: "2022-05-08" },
        ],
      }),
    ).toEqual({ id: 20, ambiguous: false });
  });

  it("keeps truncated pages pending before making alias detail requests", async () => {
    const { tmdb, fetchImpl } = detailsFixture(() => ({ total_pages: 3, results: [tv(15, "共享标题")] }));
    expect(await tmdb.search("tv", ["共享标题"], 2022)).toEqual({ id: null, ambiguous: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("accepts an explicitly matched typed ID even with malformed optional aliases", async () => {
    const { tmdb } = detailsFixture(() =>
      tv(42, "确定作品", "2022-05-01", "确定作品", { alternative_titles: { results: false } }),
    );
    expect(await tmdb.details("tv", 42)).toMatchObject({ id: 42, aliases: [] });
  });
});
