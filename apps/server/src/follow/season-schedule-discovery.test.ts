import { describe, expect, it, vi } from "vitest";
import { createFollowInspector } from "./inspect";

const canonical = 901;
const standalone = 902;
const seasonName = "积木城的来信";
const work = "星辰旅记";
const episodes = [
  { name: "远海的来信", overview: "在出发前的最后一夜，队伍收到一封来自远方灯塔的信，决定绕道前往那片新海域。" },
  { name: "穿过旧隧道", overview: "风暴让各队失去联络，他们需要穿越潮汐留下的旧隧道，在天亮之前回到城镇。" },
  { name: "地图和符号", overview: "调查人员终于读懂墙上的符号，发现过去记录着另一艘已经失踪的调查船留下的路线。" },
  { name: "抵达灯塔", overview: "孩子们终于看见灯塔重新亮起，发现城镇守夜人把为远海准备的救生物资放进了仓库。" },
];

function inspect({ competing = false, genericName = false } = {}) {
  const embyItems = (...Items: object[]) => Response.json({ Items, TotalRecordCount: Items.length });
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "emby.test") {
      if (url.searchParams.get("Ids") === "series")
        return embyItems({ Id: "series", Type: "Series", Name: work, ProviderIds: { Tmdb: String(canonical) } });
      if (url.searchParams.get("ParentId") === "series") {
        return embyItems(
          ...episodes.slice(0, 3).map(({ name, overview }, index) => ({
            Id: `episode-${index}`,
            Type: "Episode",
            Name: name,
            SeriesId: "series",
            ParentIndexNumber: 5,
            IndexNumber: index + 1,
            Overview: overview,
            Path: `/series {tmdb-${canonical}}/S05E0${index + 1}.strm`,
          })),
        );
      }
    }
    const title = genericName ? "第 5 季" : seasonName;
    const standaloneTitle = `${work}之${seasonName}`;
    if (url.pathname === "/3/search/tv") {
      expect(url.searchParams.get("query")).toBe(seasonName);
      return Response.json({
        total_pages: 1,
        results: [
          { id: canonical, name: work },
          { id: 900, name: `另外一部${seasonName}` },
          { id: standalone, name: standaloneTitle, first_air_date: "2010-07-02" },
        ],
      });
    }
    if (url.pathname === `/3/tv/${canonical}`) {
      return Response.json({
        id: canonical,
        name: work,
        seasons: [{ season_number: 5, air_date: "2009-06-01", name: title, episode_count: episodes.length }],
      });
    }
    if (url.pathname === `/3/tv/${standalone}`) {
      return Response.json({
        id: standalone,
        name: standaloneTitle,
        seasons: [{ season_number: 1, air_date: "2010-07-02", name: "Season 1", episode_count: episodes.length }],
      });
    }
    const season =
      url.pathname === `/3/tv/${canonical}/season/5` ? 5 : url.pathname === `/3/tv/${standalone}/season/1` ? 1 : null;
    if (season == null) return new Response(null, { status: 404 });
    return Response.json({
      season_number: season,
      episodes: episodes.map(({ name, overview }, index) => ({
        episode_number: index + 1,
        name: season === 1 && competing ? `另一部剧的第${index + 1}个故事` : name,
        overview: season === 1 && competing ? "" : overview,
        air_date: season === 5 ? (index === 0 ? "2009-06-01" : null) : `2010-07-0${index + 2}`,
      })),
    });
  });
  const result = createFollowInspector(() => ({
    embyBaseUrl: "https://emby.test",
    embyApiKey: "fixture",
    tmdbToken: "fixture",
    fetchImpl,
  }))({
    items: [{ itemId: "series", name: work, type: "Series", year: 2009, imageTag: null }],
    overrides: { identity: {}, seasons: {} },
    now: new Date("2026-12-03T08:00:00Z"),
    signal: new AbortController().signal,
    forceCatalog: false,
  });
  return { result, fetchImpl };
}

describe("supplemental broadcast dates in a virtual library", () => {
  it("finds a matching standalone season and checks confirmed missing episodes on the original work", async () => {
    const { result, fetchImpl } = inspect();
    expect((await result).works).toMatchObject([
      {
        tmdbId: canonical,
        itemIds: ["series"],
        seasons: [
          {
            seasonNumber: 5,
            status: "missing",
            aired: 4,
            owned: 3,
            missing: [4],
            scheduleSource: { tmdbId: standalone, seasonNumber: 1 },
          },
        ],
      },
    ]);
    expect(fetchImpl.mock.calls.map(([input]) => new URL(String(input)).pathname)).not.toContain("/3/tv/900");
  });

  it("retains pending when a similarly named independent catalogue contains different episodes", async () => {
    const { result } = inspect({ competing: true });
    const [firstSeason] = (await result).works[0]!.seasons;
    expect(firstSeason).toMatchObject({ status: "pending", missing: [], reviewReasons: ["tmdb_missing_air_dates"] });
    expect(firstSeason?.scheduleSource).toBeUndefined();
  });

  it("avoids supplementary TMDB search for generic season names", async () => {
    const { result, fetchImpl } = inspect({ genericName: true });
    await result;
    expect(fetchImpl.mock.calls.map(([input]) => new URL(String(input)).pathname)).not.toContain("/3/search/tv");
  });
});
