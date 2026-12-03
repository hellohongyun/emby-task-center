import type { VirtualLibraryItem } from "@emby-task-center/contracts/virtual-library";
import { describe, expect, it, vi } from "vitest";
import { createFollowInspector } from "./inspect";

const choices = [
  { itemId: "main", name: "航路纪事", type: "Series", year: 2022, imageTag: null },
  { itemId: "part-two", name: "航路纪事 第二季", type: "Series", year: 2024, imageTag: null },
] as const;
const seasonDates = { main: "2022-04-03", "part-two": "2024-04-07" };
const catalogIds = { main: 42, "part-two": 44 };
const embyItems = (...items: object[]) => Response.json({ Items: items, TotalRecordCount: items.length });
const episodeTitles = ["出发", "返程", "新的航路"];

function catalogDate(id: keyof typeof catalogIds, index: number) {
  return index === 0 ? seasonDates[id] : `2024-04-${7 + index * 7}`;
}

function run(selection: VirtualLibraryItem[], { embedded = false, subtitled = false } = {}) {
  const fetchImpl = vi.fn<typeof fetch>(async (request) => {
    const url = new URL(String(request));
    if (url.hostname === "source.test") {
      const id = (url.searchParams.get("Ids") ?? url.searchParams.get("ParentId")) as keyof typeof catalogIds;
      const choice = selection.find(({ itemId }) => itemId === id);
      if (!choice) throw new Error("unexpected Emby fixture item");
      if (url.searchParams.has("ParentId")) {
        const otherSeason =
          embedded && id === "main"
            ? [0, 1].map((index) => ({
                Id: `embedded-${index}`,
                Type: "Episode",
                SeriesId: id,
                Name: episodeTitles[index],
                IndexNumber: index + 1,
                ParentIndexNumber: 2,
                PremiereDate: catalogDate("part-two", index),
                Path: `/tv/航路纪事 {tmdb-42}/航路纪事 第二季 {tmdb-44}/S02E0${index + 1}.strm`,
              }))
            : [];
        return embyItems(
          {
            Id: `${id}-episode-1`,
            Type: "Episode",
            SeriesId: id,
            Name: "出发",
            IndexNumber: 1,
            ParentIndexNumber: id === "main" || subtitled ? 1 : 2,
            PremiereDate: seasonDates[id],
          },
          ...otherSeason,
        );
      }
      return embyItems({
        Id: id,
        Name: choice.name,
        Type: "Series",
        ProductionYear: choice.year,
        PremiereDate: seasonDates[id],
        ProviderIds: { Tmdb: String(catalogIds[id]) },
      });
    }
    const id = url.pathname.startsWith("/3/tv/42") ? "main" : "part-two";
    const count = id === "main" ? 1 : embedded ? 3 : 2;
    if (url.pathname.endsWith("/aggregate_credits"))
      return Response.json({
        id: catalogIds[id],
        cast: ["The Captain", "The Doctor", "The Pilot"].map((character, index) => ({
          id: 100 + index,
          roles: [{ character, episode_count: 8 }],
        })),
      });
    if (url.pathname.endsWith("/season/1"))
      return Response.json({
        season_number: 1,
        episodes: Array.from({ length: count }, (_, index) => ({
          season_number: 1,
          episode_number: index + 1,
          name: episodeTitles[index],
          air_date: catalogDate(id, index),
        })),
      });
    return Response.json({
      id: catalogIds[id],
      name: id === "main" ? "航路纪事" : "航路纪事：回声",
      original_name:
        id === "main" ? "Voyager Chronicles" : subtitled ? "Voyager Chronicles: Echo" : "Voyager Chronicles Season 2",
      first_air_date: seasonDates[id],
      last_air_date: id === "main" ? "2024-03-31" : null,
      alternative_titles: { results: id === "main" || subtitled ? [] : [{ title: "航路纪事 第二季" }] },
      seasons: [{ season_number: 1, episode_count: count, air_date: seasonDates[id], name: "第 1 季" }],
    });
  });
  return createFollowInspector(() => ({
    embyBaseUrl: "https://source.test",
    embyApiKey: "local-emby-fixture",
    tmdbToken: "local-tmdb-fixture",
    fetchImpl,
  }))({
    items: selection,
    overrides: { identity: {}, seasons: {} },
    now: new Date("2026-12-02T12:00:00Z"),
    signal: new AbortController().signal,
    forceCatalog: false,
  });
}

describe("independent TMDB catalogs", () => {
  it("groups verified continuations visually and compares inventory against each catalog", async () => {
    const result = await run([...choices]);
    expect(result.works).toMatchObject([
      { tmdbId: 42, family: { order: 1 }, seasons: [{ seasonNumber: 1, owned: 1, missing: [] }] },
      {
        tmdbId: 44,
        family: { order: 2 },
        itemIds: ["part-two"],
        seasons: [{ seasonNumber: 1, aired: 2, owned: 1, missing: [2] }],
        mappings: [{ localSeason: 2, tmdbSeason: 1, manual: false }],
      },
    ]);
    expect(result.works[0]?.family?.key).toBe(result.works[1]?.family?.key);
  });

  it("checks an isolated sequel using its own season numbering when only that title was selected", async () => {
    const result = await run([choices[1]]);
    expect(result.works).toMatchObject([{ tmdbId: 44, seasons: [{ seasonNumber: 1, missing: [2] }] }]);
    expect(result.works[0]?.family).toBeUndefined();
  });

  it("partitions a verified independently cataloged season inside one Emby series", async () => {
    const result = await run([choices[0]], { embedded: true });
    expect(result.works).toMatchObject([
      { tmdbId: 42, itemIds: ["main"], seasons: [{ owned: 1, missing: [] }] },
      { tmdbId: 44, itemIds: ["main"], seasons: [{ aired: 3, owned: 2, missing: [3] }] },
    ]);
    expect(result.works[1]?.mappings).toMatchObject([{ localSeason: 2, tmdbSeason: 1, manual: false }]);
  });

  it("groups a subtitled sequel with its original without using the family order as a season number", async () => {
    const result = await run([choices[0], { ...choices[1], name: "航路纪事：回声" }], { subtitled: true });
    expect(result.works).toMatchObject([
      { tmdbId: 42, family: { key: "tmdb-tv:42", order: 1 }, seasons: [{ owned: 1, missing: [] }] },
      {
        tmdbId: 44,
        family: { key: "tmdb-tv:42", order: 2 },
        seasons: [{ seasonNumber: 1, aired: 2, owned: 1, missing: [2] }],
        mappings: [{ localSeason: 1, tmdbSeason: 1 }],
      },
    ]);
  });
});
