import { describe, expect, it } from "vitest";
import { createFollowInspector } from "./inspect";
import { analyzeFollowSeasons } from "./season-analysis";
import type { EmbyFollowEpisode, EmbyFollowSeries, FollowSeason } from "./source-types";

const now = new Date("2026-12-02T08:00:00Z");
const first = "2026-10-01";
const second = "2026-10-08";

function season(seasonNumber: number, ...dates: (string | null)[]): FollowSeason {
  return {
    seasonNumber,
    name: null,
    episodes: dates.map((airDate, index) => ({ number: index + 1, name: "", airDate })),
  };
}

function local(...numbers: number[]): EmbyFollowSeries {
  return {
    itemId: "local",
    name: "远山",
    path: null,
    episodes: numbers.map((number): EmbyFollowEpisode => ({
      seasonNumber: 1,
      number,
      endNumber: null,
      name: "",
      airDate: number === 1 ? first : null,
      path: null,
    })),
  };
}

describe("follow season review reasons", () => {
  it("distinguishes confirmed catalogue coverage from aired coverage and explains missing dates", () => {
    const result = analyzeFollowSeasons({ seasons: [season(1, first, null)], series: [local(1, 2)], now });
    expect(result.seasons[0]).toMatchObject({
      status: "catalog_complete",
      aired: 1,
      owned: 1,
      catalogOwned: 2,
      catalogEpisodes: 2,
      reviewReasons: ["tmdb_missing_air_dates"],
      missing: [],
    });
  });

  it("distinguishes a trailing unscheduled season from a past season with missing data, a scheduled season and a failed read", () => {
    const seasons = [
      season(1),
      { ...season(2), airDate: first },
      { ...season(3), airDate: "2027-01-02" },
      { ...season(4), complete: false },
      season(5),
    ];
    const result = analyzeFollowSeasons({ seasons, series: [local()], now });
    expect(result.seasons).toMatchObject([
      { status: "pending", reviewReasons: ["tmdb_no_schedule"] },
      { status: "pending", reviewReasons: ["tmdb_no_schedule"] },
      { status: "upcoming" },
      { status: "pending", reviewReasons: ["tmdb_catalog_unavailable"] },
      { seasonNumber: 5, status: "unscheduled", missing: [], nextEpisode: null },
    ]);
    expect(result.seasons[0]).not.toHaveProperty("catalogOwned");
    expect(result.seasons[2]).not.toHaveProperty("reviewReasons");
    expect(result.seasons[4]).not.toHaveProperty("reviewReasons");
  });

  it("retains review when the unannounced season already has Emby inventory or an unreadable inventory", () => {
    const seasons = [season(1, first), season(2)];
    const localFile = local(1);
    localFile.episodes.push({ ...localFile.episodes[0]!, seasonNumber: 2, number: 2, airDate: null });
    const result = analyzeFollowSeasons({ seasons, series: [localFile], now });
    expect(result.seasons[1]).toMatchObject({
      status: "pending",
      missing: [],
      reviewReasons: ["tmdb_no_schedule", "season_mapping_ambiguous"],
    });
    const interrupted = analyzeFollowSeasons({ seasons, series: [{ ...local(), complete: false }], now });
    expect(interrupted.seasons[1]).toMatchObject({
      status: "pending",
      reviewReasons: ["tmdb_no_schedule", "emby_inventory_incomplete"],
    });
  });

  it("does not flag the work when the only ambiguous file points to an already complete season", () => {
    const seasons = [season(1, first), season(2, second), season(3)];
    const localFile = local(1);
    localFile.episodes.push(
      { ...localFile.episodes[0]!, seasonNumber: 2, airDate: second },
      { ...localFile.episodes[0]!, seasonNumber: 9, path: "/unknown.S01E01.strm", airDate: null },
    );
    const result = analyzeFollowSeasons({ seasons, series: [localFile], now });
    expect(result.seasons.map(({ status }) => status)).toEqual(["complete", "complete", "unscheduled"]);
    expect(result.warning).toBeNull();
  });

  it("can report a proven missing episode despite another episode with no air date", () => {
    const result = analyzeFollowSeasons({ seasons: [season(1, first, second, null)], series: [local(1)], now });
    expect(result.seasons[0]).toMatchObject({ status: "missing", missing: [2], catalogOwned: 1, catalogEpisodes: 3 });
    expect(result.seasons[0]).not.toHaveProperty("reviewReasons");
  });

  it("lists only the affected season for an out-of-catalogue episode number", () => {
    const result = analyzeFollowSeasons({
      seasons: [season(1, first, second), season(2, "2026-11-01")],
      series: [local(1, 3)],
      now,
    });
    expect(result.seasons).toMatchObject([
      { status: "pending", outsideCatalogCount: 1, reviewReasons: ["emby_numbers_outside_catalog"], missing: [] },
      { status: "missing", missing: [1] },
    ]);
    expect(result.seasons[1]).not.toHaveProperty("reviewReasons");
  });

  it("reports the catalogue as covered while explaining missing dates and counting extra Emby numbers once", () => {
    const catalog = season(1, first, null, null);
    const result = analyzeFollowSeasons({ seasons: [catalog], series: [local(1, 2, 3, 4, 4, 5)], now });
    expect(result.seasons[0]).toMatchObject({
      status: "catalog_complete",
      catalogEpisodes: 3,
      catalogOwned: 3,
      aired: 1,
      outsideCatalogCount: 2,
      reviewReasons: ["tmdb_missing_air_dates", "emby_numbers_outside_catalog"],
      missing: [],
    });
    expect(result.warning).toBeNull();
  });

  it("distinguishes incomplete inventory from uncertainty about which season was read", () => {
    const seasons = [season(1, first, second), season(2, "2026-11-01")];
    const interrupted = analyzeFollowSeasons({ seasons, series: [{ ...local(1), complete: false }], now });
    expect(interrupted.seasons.map(({ reviewReasons }) => reviewReasons)).toEqual([
      ["emby_inventory_incomplete"],
      ["emby_inventory_incomplete"],
    ]);
    const unplaced = local(1);
    unplaced.episodes[0] = { ...unplaced.episodes[0]!, seasonNumber: 8, airDate: null };
    const ambiguous = analyzeFollowSeasons({ seasons, series: [unplaced], now });
    expect(ambiguous.seasons.map(({ reviewReasons }) => reviewReasons)).toEqual([
      ["season_mapping_ambiguous"],
      ["season_mapping_ambiguous"],
    ]);
  });

  it("explains when another unresolved library item might cover a gap", async () => {
    const embyItems = (...Items: object[]) => Response.json({ Items, TotalRecordCount: Items.length });
    const name = "远山纪事";
    const inspect = createFollowInspector(() => ({
      embyBaseUrl: "https://emby.test",
      embyApiKey: "test-key",
      tmdbToken: "test-token",
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.hostname === "emby.test") {
          if (url.searchParams.get("Ids") === "local")
            return embyItems({ Id: "local", Name: name, Type: "Series", ProviderIds: { Tmdb: "42" } });
          if (url.searchParams.get("ParentId") === "local") return embyItems();
          return new Response(null, { status: 503 });
        }
        if (url.pathname.endsWith("/season/1")) {
          return Response.json({
            season_number: 1,
            episodes: [{ episode_number: 1, name: "初行", air_date: first }],
          });
        }
        return Response.json({
          id: 42,
          name,
          seasons: [{ season_number: 1, episode_count: 1, air_date: first }],
        });
      },
    }));
    const result = await inspect({
      items: ["local", "unavailable"].map((itemId) => ({ itemId, name, type: "Series", year: 2026, imageTag: null })),
      overrides: { identity: {}, seasons: {} },
      now,
      signal: new AbortController().signal,
      forceCatalog: false,
    });
    expect(result.works.find(({ tmdbId }) => tmdbId === 42)?.seasons).toMatchObject([
      { status: "pending", missing: [], reviewReasons: ["related_work_unmatched"] },
    ]);
  });
});
