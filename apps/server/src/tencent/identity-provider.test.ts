import { describe, expect, it, vi } from "vitest";
import { createEmbyLibraryReader } from "../integrations/emby-library-reader";
import type { EmbyClient } from "../integrations/emby-client";
import { createTmdbClient, type TmdbClient, type TmdbMedia } from "../tmdb/client";
import type { InventoryCandidate } from "./match";
import { createTencentIdentityProvider } from "./identity-provider";

const candidate: InventoryCandidate = {
  libraryItemId: 1,
  rootId: 1,
  embyItemId: "series",
  title: "动画",
  year: 2022,
  tmdbId: 100,
  rootName: "动漫",
  seasons: [1, 2],
  episodes: [],
  aliases: [],
  valid: true,
};
function setup(items: unknown[], detail?: Partial<TmdbMedia>) {
  const get = vi.fn(async (_query: URLSearchParams) => ({ Items: items, TotalRecordCount: items.length }));
  const reader = createEmbyLibraryReader(get);
  const emby = { configured: true, ...reader } as EmbyClient;
  const details = vi.fn(async () => ({ id: 100, mediaType: "tv", seasons: [], ...detail }) as TmdbMedia);
  return {
    get,
    details,
    provider: createTencentIdentityProvider(emby, detail ? ({ details } as unknown as TmdbClient) : undefined),
  };
}
const episode = (season: number, number: number, premiere: string, extra = {}) => ({
  Id: `s${season}e${number}`,
  Type: "Episode",
  ParentIndexNumber: season,
  IndexNumber: number,
  PremiereDate: premiere,
  Name: `第${number}集`,
  RunTimeTicks: 14_150_000_000,
  ...extra,
});

describe("Tencent identity provider metadata evidence", () => {
  it("requests and preserves actual Emby episode name, .NET premiere date and ticks", async () => {
    const { get, provider } = setup([episode(1, 1, "2022-07-31T10:00:00.1234567Z", { Name: "神秘的魂殿" })]);
    const result = await provider(candidate, new AbortController().signal);
    expect(get.mock.calls[0][0].get("Fields")).toBe(
      "IndexNumber,IndexNumberEnd,ParentIndexNumber,PremiereDate,RunTimeTicks",
    );
    expect(get.mock.calls[0][0].get("ParentId")).toBe("series");
    expect(result.seasons[0]).toMatchObject({
      season: 1,
      premiereDate: "2022-07-31",
      premiereYear: 2022,
      episodes: [{ number: 1, title: "神秘的魂殿", airDate: "2022-07-31", durationSeconds: 1415 }],
    });
  });
  it("never promotes the earliest available episode or combined file into a season premiere", async () => {
    const { provider } = setup([episode(1, 2, "2022-08-07"), episode(2, 1, "2022-07-31", { IndexNumberEnd: 2 })]);
    const result = await provider(candidate, new AbortController().signal);
    expect(result.seasons[0].premiereDate).toBeUndefined();
    expect(result.seasons[1]).toEqual({ season: 2, episodes: [] });
  });
  it("uses verified TMDB season metadata, not the series year or largest local episode", async () => {
    const { provider, details } = setup([episode(1, 99, "2023-05-01")], {
      genres: ["Animation"],
      seasons: [{ seasonNumber: 1, name: "年番", airDate: "2022-07-31", episodeCount: 104 }],
    });
    const result = await provider(candidate, new AbortController().signal);
    expect(details).toHaveBeenCalledWith("tv", 100);
    expect(result).toMatchObject({
      contentKind: "animation",
      seasons: [{ season: 1, title: "年番", episodeCount: 104, premiereDate: "2022-07-31" }],
    });
  });
  it("accepts per-season dates and names from the actual TMDB client's season-summary parser", async () => {
    const reader = createEmbyLibraryReader(async () => ({ Items: [episode(1, 2, "2022-08-07")], TotalRecordCount: 1 }));
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 100,
          name: "动画",
          original_name: "动画",
          first_air_date: "2017-01-01",
          genres: [{ id: 16, name: "动画" }],
          seasons: [{ season_number: 1, name: "年番", air_date: "2022-07-31", episode_count: 104 }],
        }),
      ),
    );
    const tmdb = createTmdbClient({ token: "fixture", fetchImpl: fetcher });
    const result = await createTencentIdentityProvider({ configured: true, ...reader } as EmbyClient, tmdb)(
      candidate,
      new AbortController().signal,
    );
    expect(new URL(String(fetcher.mock.calls[0][0])).pathname).toBe("/3/tv/100");
    expect(result.seasons[0]).toMatchObject({
      premiereDate: "2022-07-31",
      premiereYear: 2022,
      title: "年番",
      episodeCount: 104,
    });
  });
  it("skips remote metadata when every known local season has episode-one premiere evidence", async () => {
    const { provider, details } = setup([episode(1, 1, "2022-07-31"), episode(2, 1, "2023-07-31")], {
      genres: ["Animation"],
    });
    const result = await provider(candidate, new AbortController().signal);
    expect(details).not.toHaveBeenCalled();
    expect(result.seasons.map((s) => s.premiereDate)).toEqual(["2022-07-31", "2023-07-31"]);
  });
  it("keeps exact-date conflict sticky across duplicate TMDB records", async () => {
    const { provider } = setup([episode(1, 1, "2022-07-31")], {
      seasons: [
        { seasonNumber: 1, name: "同一季", airDate: "2022-08-01", episodeCount: 10 },
        { seasonNumber: 1, name: "同一季", airDate: "2022-08-01", episodeCount: 10 },
      ],
    });
    const result = await provider(candidate, new AbortController().signal);
    expect(result.seasons[0]).toMatchObject({ premiereDate: null, premiereYear: null });
    expect(result.warnings).toHaveLength(1);
  });
  it("does not resolve conflicting Emby episode-one dates using a later TMDB record", async () => {
    const { provider } = setup([episode(1, 1, "2022-07-31"), episode(1, 1, "2022-08-01", { Id: "other" })], {
      seasons: [{ seasonNumber: 1, name: "同一季", airDate: "2022-07-31", episodeCount: 10 }],
    });
    expect((await provider(candidate, new AbortController().signal)).seasons[0].premiereDate).toBeNull();
  });
  it("rejects invalid dates and wrong TMDB identities without discarding good local metadata", async () => {
    const { provider } = setup([episode(1, 1, "2022-02-30"), episode(2, 1, "2022-07-31Tgarbage")], {
      id: 999,
      seasons: [{ seasonNumber: 1, name: "不可信", airDate: "2022-07-31", episodeCount: 999 }],
    });
    const result = await provider(candidate, new AbortController().signal);
    expect(result.seasons.every((s) => !s.premiereDate && !s.episodeCount)).toBe(true);
    expect(result.warnings?.[0]).toContain("身份不符");
  });
  it("preserves an explicit local version classification when remote genres disagree", async () => {
    const { provider } = setup([episode(1, 1, "2022-07-31")], { genres: ["Animation"] });
    const result = await provider({ ...candidate, contentKind: "live_action" }, new AbortController().signal);
    expect(result.contentKind).toBe("live_action");
    expect(result.warnings?.[0]).toContain("分类不一致");
  });
  it("honors cancellation before and after a pending read", async () => {
    const controller = new AbortController();
    const emby = {
      configured: true,
      listItemEpisodes: vi.fn(async () => {
        controller.abort();
        return [];
      }),
    } as unknown as EmbyClient;
    await expect(createTencentIdentityProvider(emby)(candidate, controller.signal)).rejects.toBeDefined();
    const disabled = { configured: false } as EmbyClient;
    await expect(createTencentIdentityProvider(disabled)(candidate, new AbortController().signal)).rejects.toThrow(
      "不可用",
    );
  });
});
