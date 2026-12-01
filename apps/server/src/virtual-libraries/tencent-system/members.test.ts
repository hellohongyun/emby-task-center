import { describe, expect, it } from "vitest";
import { buildTencentSystemLibraries } from "./members";
import { fakeSnapshots, fakeWork } from "./test-support";

const builtAt = "2026-01-01T00:00:00.000Z";

function build(works: Parameters<typeof fakeSnapshots>[0], options?: Parameters<typeof fakeSnapshots>[1]) {
  return buildTencentSystemLibraries(fakeSnapshots(works, options), builtAt);
}

function entriesOf(
  libraries: ReturnType<typeof build>,
  key: "tencent:hot" | "tencent:search" | "tencent:rising" | "tencent:upcoming",
) {
  return libraries.find((library) => library.key === key)!;
}

describe("tencent system library member builder", () => {
  it("merges categories by board rank, then fixed category order, then stable id", () => {
    const libraries = build([
      fakeWork({ id: "https://v/cid-a3", title: "动画第三", ranks: [{ category: "anime", rank: 3 }] }),
      fakeWork({ id: "https://v/cid-t1", title: "电视剧第一", ranks: [{ category: "tv", rank: 1 }] }),
      fakeWork({ id: "https://v/cid-a1", title: "动画第一", ranks: [{ category: "anime", rank: 1 }] }),
      fakeWork({
        id: "https://v/cid-m2",
        title: "电影第二",
        category: "movie",
        ranks: [{ category: "movie", rank: 2 }],
        match: { targetType: "movie", embyItemId: "emby-movie-1" },
        availability: { localEpisodeNumbers: [1] },
      }),
    ]);
    const hot = entriesOf(libraries, "tencent:hot");
    expect(hot.entries.map((entry) => entry.title)).toEqual(["动画第一", "电视剧第一", "电影第二", "动画第三"]);
    expect(hot.entries[0]!.rank).toBe(1);
    expect(hot.state.workCount).toBe(4);
  });

  it("keeps one player entry for the same real Emby series mapped from several Tencent seasons", () => {
    const libraries = build([
      fakeWork({
        id: "https://v/cid-s5",
        title: "第五季",
        ranks: [{ category: "anime", rank: 1 }],
        match: { embyItemId: "series-shared", season: 5 },
      }),
      fakeWork({
        id: "https://v/cid-s6",
        title: "第六季",
        ranks: [{ category: "anime", rank: 2 }],
        match: { embyItemId: "series-shared", season: 6 },
      }),
    ]);
    const hot = entriesOf(libraries, "tencent:hot");
    expect(hot.entries).toHaveLength(2);
    expect(hot.entries[0]!.seasonLabel).toBe("第 5 季");
    expect(hot.entries[1]!.seasonLabel).toBe("第 6 季");
    expect(hot.items.map((item) => item.itemId)).toEqual(["series-shared"]);
    expect(hot.state.playerEntryCount).toBe(1);
  });

  it("expands one Tencent work mapped to several real series without fabricating a merged work", () => {
    const libraries = build([
      fakeWork({
        id: "https://v/cid-cross",
        title: "前后作合集目录",
        ranks: [{ category: "anime", rank: 1 }],
        match: {
          embyItemId: "series-part-1",
          segments: [
            { embyItemId: "series-part-1", title: "前作", season: 1 },
            { embyItemId: "series-part-2", title: "续作", season: 1 },
          ],
        },
      }),
    ]);
    const hot = entriesOf(libraries, "tencent:hot");
    expect(hot.entries).toHaveLength(1);
    expect(hot.items.map((item) => item.itemId)).toEqual(["series-part-1", "series-part-2"]);
    expect(hot.entries[0]!.mappings).toHaveLength(2);
  });

  it("keeps partially playable seasons in the player but marks the shortfall honestly", () => {
    const libraries = build([
      fakeWork({
        id: "https://v/cid-partial",
        title: "部分集数",
        ranks: [{ category: "tv", rank: 1 }],
        episodes: [1, 2, 3, 4],
        availability: {
          status: "missing_episodes",
          localEpisodeNumbers: [1, 2],
          missingEpisodes: [{ number: 3 } as never, { number: 4 } as never],
        },
      }),
    ]);
    const hot = entriesOf(libraries, "tencent:hot");
    const entry = hot.entries[0]!;
    expect(entry.playback).toBe("partial");
    expect(entry.holdingEpisodeCount).toBe(2);
    expect(entry.missingEpisodeCount).toBe(2);
    expect(hot.items.map((item) => item.itemId)).toEqual(["https://v/cid-partial-series"]);
  });

  it("excludes a matched series whose target season has no local episode at all", () => {
    const libraries = build([
      fakeWork({
        id: "https://v/cid-missing-season",
        title: "只有前四季",
        ranks: [{ category: "tv", rank: 1 }],
        availability: {
          status: "missing_season",
          localEpisodeNumbers: [],
          missingEpisodes: [{ number: 1 } as never],
        },
      }),
    ]);
    const hot = entriesOf(libraries, "tencent:hot");
    expect(hot.entries[0]!.playback).toBe("unavailable");
    expect(hot.entries[0]!.playbackReason).toContain("分季");
    expect(hot.items).toHaveLength(0);
    expect(hot.state.playerEntryCount).toBe(0);
  });

  it("does not treat the upcoming board as always unreleased", () => {
    const libraries = build([
      fakeWork({
        id: "https://v/cid-upcoming-released",
        title: "期待榜已上线",
        ranks: [{ board: "upcoming", category: "tv", rank: 1 }],
        availability: { status: "available" },
      }),
      fakeWork({
        id: "https://v/cid-upcoming-pending",
        title: "期待榜未上线",
        ranks: [{ board: "upcoming", category: "tv", rank: 2 }],
        releaseState: "upcoming",
        availability: { status: "upcoming" },
      }),
    ]);
    const upcoming = entriesOf(libraries, "tencent:upcoming");
    expect(upcoming.entries.map((entry) => entry.playback)).toEqual(["playable", "upcoming"]);
    expect(upcoming.items.map((item) => item.itemId)).toEqual(["https://v/cid-upcoming-released-series"]);
  });

  it("maps a confirmed movie feature once, without per-language duplicates", () => {
    const libraries = build([
      fakeWork({
        id: "https://v/cid-movie",
        title: "电影正片",
        category: "movie",
        ranks: [{ category: "movie", rank: 1 }],
        feature: true,
        episodes: [],
        match: { targetType: "movie", embyItemId: "emby-movie-9", season: null },
        availability: { localEpisodeNumbers: [1] },
      }),
    ]);
    const hot = entriesOf(libraries, "tencent:hot");
    expect(hot.entries).toHaveLength(1);
    expect(hot.items).toEqual([{ itemId: "emby-movie-9", name: "电影正片（Emby）", type: "Movie", year: null }]);
    expect(hot.entries[0]!.mappings[0]!.type).toBe("Movie");
  });

  it("keeps unsupported boards distinct from failures and never fabricates members", () => {
    const libraries = build(
      [
        fakeWork({
          id: "https://v/cid-tv",
          title: "电视剧",
          ranks: [{ board: "rising", category: "tv", rank: 1 }],
        }),
      ],
      { boards: { tv: { rising: { error: "HTTP 502" } } } },
    );
    const rising = entriesOf(libraries, "tencent:rising");
    const movie = rising.state.categories.find((category) => category.category === "movie")!;
    expect(movie.supported).toBe(false);
    expect(movie.error).toBeNull();
    const tv = rising.state.categories.find((category) => category.category === "tv")!;
    expect(tv.error).toBe("HTTP 502");
    expect(rising.entries.map((entry) => entry.title)).toEqual(["电视剧"]);
    expect(rising.state.lastSuccessAt).not.toBeNull();
  });

  it("ignores works that are no longer current on the board", () => {
    const libraries = build([
      fakeWork({
        id: "https://v/cid-old",
        title: "已下榜",
        ranks: [{ category: "anime", rank: 1, current: false }],
      }),
    ]);
    const hot = entriesOf(libraries, "tencent:hot");
    expect(hot.entries).toHaveLength(0);
    expect(hot.state.workCount).toBe(0);
    expect(hot.items).toHaveLength(0);
  });

  it("records a pending state when no category has ever synced successfully", () => {
    const libraries = buildTencentSystemLibraries(
      fakeSnapshots([], {
        boards: {
          anime: { hot: { lastSuccessAt: null } },
          tv: { hot: { lastSuccessAt: null } },
          movie: { hot: { lastSuccessAt: null } },
          variety: { hot: { lastSuccessAt: null } },
          documentary: { hot: { lastSuccessAt: null } },
        },
      }),
      builtAt,
    );
    const hot = entriesOf(libraries, "tencent:hot");
    expect(hot.state.lastSuccessAt).toBeNull();
    expect(hot.state.categories.every((category) => category.lastSuccessAt === null || !category.supported)).toBe(true);
  });
});
