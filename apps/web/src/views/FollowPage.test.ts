import type { FollowLibrary, FollowSeasonResult } from "@emby-task-center/contracts/follow";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/vue";
import { afterEach, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
import FollowSeasonRow from "../components/virtual-libraries/FollowSeasonRow.vue";
import VirtualLibraryFollow from "../components/virtual-libraries/VirtualLibraryFollow.vue";
import { APP_SERVICES } from "../state/app-services";
import FollowPage from "./FollowPage.vue";

const library: FollowLibrary = {
  id: "one",
  name: "我的剧集",
  posterImageTag: "my-cover",
  state: "ready",
  checkedAt: "2026-12-02T12:00:00Z",
  error: null,
  works: [
    {
      key: "tv:19",
      type: "tv",
      title: "多季剧",
      year: 2024,
      overview: "作品内容。",
      tmdbId: 19,
      tmdbStatus: "Returning Series",
      match: "matched",
      itemIds: ["selected-series", "alternate-series"],
      seasons: [
        { seasonNumber: 1, name: "第一季", status: "complete", aired: 12, owned: 12, missing: [], nextEpisode: null },
        {
          seasonNumber: 2,
          name: "第二季",
          status: "missing",
          aired: 4,
          owned: 3,
          missing: [3],
          nextEpisode: { number: 5, airDate: "2026-12-07" },
        },
        { seasonNumber: 3, name: "第三季", status: "pending", aired: 2, owned: 0, missing: [], nextEpisode: null },
        {
          seasonNumber: 4,
          name: "第四季",
          status: "upcoming",
          aired: 0,
          owned: 0,
          missing: [],
          nextEpisode: { number: 1, airDate: "2027-06-03" },
        },
      ],
      mappings: [{ itemId: "selected-series", itemName: "某剧", localSeason: 1, tmdbSeason: 2, manual: false }],
      warning: null,
    },
    {
      key: "movie:40",
      type: "movie",
      title: "电影",
      year: 2025,
      overview: null,
      tmdbId: 40,
      tmdbStatus: null,
      match: "matched",
      itemIds: ["movie"],
      seasons: [],
      mappings: [],
      warning: null,
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const reply = (value: unknown, status = 200) => Response.json(value, { status });
async function setupRouter() {
  const placeholder = { template: "<div></div>" };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/login/follow", component: placeholder },
      { path: "/login/virtual-libraries", component: placeholder },
    ],
  });
  await router.push("/login/follow?library=one");
  return router;
}

it("shows individual missing episodes and preserves pending and scheduled seasons", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async () => reply({ libraries: [library] })),
  );
  render(FollowPage, {
    global: { plugins: [await setupRouter()], provide: { [APP_SERVICES]: { requireAuth: vi.fn() } } },
  });
  expect(await screen.findByRole("heading", { name: "多季剧" })).toBeInTheDocument();
  expect(screen.getByAltText("我的剧集媒体库海报")).toHaveAttribute(
    "src",
    "/api/virtual-libraries/one/poster?tag=my-cover",
  );
  expect(screen.getByText("连载中")).toBeInTheDocument();
  const season = within(screen.getByRole("list", { name: "分季进度" }));
  expect(season.getByText("缺 E03")).toBeInTheDocument();
  expect(season.getByText("下一集 E05 · 2026-12-07")).toBeInTheDocument();
  expect(season.getByText("待核验")).toBeInTheDocument();
  expect(screen.getByText("系统会自动复查")).toBeVisible();
  const upcoming = season.getByText("第四季").closest("li")!;
  expect(within(upcoming).getByText("预计开播 E01 · 2027-06-03")).toBeInTheDocument();
  expect(within(upcoming).queryByText("连载中")).not.toBeInTheDocument();
  await fireEvent.click(screen.getByRole("button", { name: "有缺集" }));
  expect(screen.queryByRole("heading", { name: "电影" })).not.toBeInTheDocument();
});

it.each([
  { status: "unscheduled", reviewReasons: undefined, label: "暂无排期" },
  { status: "pending", reviewReasons: ["tmdb_missing_air_dates"], label: "播出日期未知" },
] as const)(
  "shows $label with its completed work and leaves it out of pending and scheduled filters",
  async (fixture) => {
    const work = library.works[0]!;
    const unscheduled: FollowSeasonResult = {
      seasonNumber: 5,
      name: "第五季",
      status: fixture.status,
      reviewReasons: fixture.reviewReasons && [...fixture.reviewReasons],
      aired: 0,
      owned: 0,
      missing: [],
      nextEpisode: null,
    };
    const fullyAired = {
      ...work,
      seasons: [
        { ...work.seasons[0]!, status: "pending" as const, reviewReasons: ["tmdb_missing_air_dates" as const] },
        unscheduled,
      ],
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ libraries: [{ ...library, works: [fullyAired] }] })));
    render(FollowPage, {
      global: { plugins: [await setupRouter()], provide: { [APP_SERVICES]: { requireAuth: vi.fn() } } },
    });

    const row = (await screen.findByText("第五季")).closest("li")!;
    expect(within(row).getByText(fixture.label)).toBeVisible();
    expect(within(row).queryByText(/待核验|缺 E\d|预计开播/)).not.toBeInTheDocument();
    expect(screen.queryByText("系统会自动复查")).not.toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: /^已播已齐$/ }));
    expect(screen.getByText(fixture.label)).toBeVisible();
    await fireEvent.click(screen.getByRole("button", { name: /^待核验$/ }));
    expect(screen.queryByText(fixture.label)).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: /^有排期$/ }));
    expect(screen.queryByText(fixture.label)).not.toBeInTheDocument();
  },
);

it("groups confirmed related works, keeping each catalog and allowing searches by alias or series name", async () => {
  const base = library.works[0]!;
  const first = {
    ...base,
    title: "北海序章",
    seasons: [base.seasons[0]!],
    family: { key: "tv:19", title: "北海纪事", order: 1 },
  };
  const sequel = {
    ...base,
    key: "tv:21",
    title: "北海新章",
    tmdbId: 21,
    aliases: ["海国远征"],
    itemIds: ["sequel"],
    seasons: [base.seasons[1]!],
    family: { ...first.family, order: 2 },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(reply({ libraries: [{ ...library, works: [first, library.works[1], sequel] }] })),
  );
  render(FollowPage, {
    global: { plugins: [await setupRouter()], provide: { [APP_SERVICES]: { requireAuth: vi.fn() } } },
  });
  const family = await screen.findByRole("region", { name: "北海纪事系列" });
  const [firstCard, sequelCard] = within(family).getAllByRole("article");
  expect(screen.getAllByRole("article")[0]).toBe(firstCard);
  expect(within(firstCard!).getByRole("heading", { name: "北海序章" })).toBeInTheDocument();
  expect(within(firstCard!).getByRole("link", { name: "TMDB 19" })).toBeInTheDocument();
  expect(within(firstCard!).queryByText("缺 E03")).not.toBeInTheDocument();
  expect(within(sequelCard!).getByRole("link", { name: "TMDB 21" })).toBeInTheDocument();
  expect(within(sequelCard!).getByText("缺 E03")).toBeInTheDocument();
  expect(within(family).queryByRole("heading", { name: "电影" })).not.toBeInTheDocument();
  const search = screen.getByRole("searchbox", { name: "搜索作品" });
  await fireEvent.update(search, "海国远征");
  expect(screen.getByRole("heading", { name: "北海新章" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "北海序章" })).not.toBeInTheDocument();
  await fireEvent.update(search, "北海纪事");
  expect(within(screen.getByRole("region", { name: "北海纪事系列" })).getAllByRole("article")).toHaveLength(2);
});

it("falls back only to Emby posters for other items in the same followed group", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ libraries: [library] })));
  render(FollowPage, {
    global: { plugins: [await setupRouter()], provide: { [APP_SERVICES]: { requireAuth: vi.fn() } } },
  });
  const poster = await screen.findByAltText("多季剧 海报");
  expect(poster).toHaveAttribute("src", "/api/virtual-libraries/one/items/selected-series/poster");
  await fireEvent.error(poster);
  const alternate = screen.getByAltText("多季剧 海报");
  expect(alternate).toHaveAttribute("src", "/api/virtual-libraries/one/items/alternate-series/poster");
  await fireEvent.error(alternate);
  expect(screen.queryByAltText("多季剧 海报")).not.toBeInTheDocument();
  await fireEvent.click(screen.getByRole("button", { name: "重新加载 多季剧 海报" }));
  expect(screen.getByAltText("多季剧 海报")).toHaveAttribute(
    "src",
    expect.stringMatching(/\/selected-series\/poster\?retry=/),
  );
});

it("distinguishes an unchecked gap count from a confirmed zero when the first check fails", async () => {
  const firstError: FollowLibrary = {
    ...library,
    checkedAt: null,
    state: "error",
    error: "暂时无法完成检查。",
    works: [{ ...library.works[0]!, tmdbId: null, detectedTmdbId: 19, seasons: [], match: "pending" }],
  };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ libraries: [firstError] })));
  render(FollowPage, {
    global: { plugins: [await setupRouter()], provide: { [APP_SERVICES]: { requireAuth: vi.fn() } } },
  });
  const overview = await screen.findByRole("region", { name: "我的剧集概览" });
  expect(within(overview).getByText("暂无核验结果")).toBeInTheDocument();
  expect(within(overview).queryByText(/^0 集$/)).not.toBeInTheDocument();
  expect(screen.queryByText("当前显示上次检查结果。")).not.toBeInTheDocument();
  expect(screen.getByText("已识别 TMDB 19，待校验")).toBeVisible();
});

it("waits for a visible follow page before reading and resumes after switching back", async () => {
  const visibility = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const fetchSpy = vi.fn(async () => reply({ libraries: [library] }));
  vi.stubGlobal("fetch", fetchSpy);
  render(FollowPage, {
    global: { plugins: [await setupRouter()], provide: { [APP_SERVICES]: { requireAuth: vi.fn() } } },
  });
  expect(fetchSpy).not.toHaveBeenCalled();
  visibility.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(await screen.findByRole("heading", { name: "多季剧" })).toBeInTheDocument();
  expect(fetchSpy).toHaveBeenCalledOnce();
});

it("compresses consecutive missing episodes and lets the reader expand a long list of disjoint ranges", () => {
  render(FollowSeasonRow, {
    props: {
      season: {
        seasonNumber: 1,
        name: "第一季",
        status: "missing",
        aired: 50,
        owned: 30,
        missing: [1, 2, 3, ...Array.from({ length: 16 }, (_, index) => 6 + index * 2)],
        nextEpisode: null,
      },
    },
  });
  expect(screen.getByText(/^缺 E01–E03/)).toBeVisible();
  const more = screen.getByText("查看其余缺集").closest("details")!;
  expect(more).not.toHaveAttribute("open");
  expect(within(more).getByText(/E36$/)).not.toBeVisible();
  more.setAttribute("open", "");
  expect(within(more).getByText(/E36$/)).toBeVisible();
});

it("explains pending seasons and distinguishes catalog coverage from verified airing", async () => {
  const pending: FollowSeasonResult = {
    seasonNumber: 2,
    name: "第二季",
    status: "pending",
    aired: 1,
    owned: 1,
    catalogEpisodes: 20,
    catalogOwned: 20,
    missing: [],
    nextEpisode: null,
    reviewReasons: ["tmdb_missing_air_dates", "episode_number_conflict"],
  };
  const { rerender } = render(FollowSeasonRow, { props: { season: pending } });
  expect(screen.getByText("确认已播 1 集 · 其中入库 1 集")).toBeVisible();
  expect(screen.getByText("目录 20 集 · 已核对入库 20 集")).toBeVisible();
  expect(screen.getByText("TMDB 部分分集缺少播出日期")).toBeVisible();
  expect(screen.getByText("Emby 与 TMDB 的集号无法完全对应")).toBeVisible();
  expect(screen.queryByText(/^缺 E/)).not.toBeInTheDocument();

  await rerender({ season: { ...pending, status: "complete", aired: 20, owned: 20, reviewReasons: undefined } });
  expect(screen.getByText("已播已齐")).toBeVisible();
  expect(screen.queryByText(/已核对入库|缺少播出日期|集号无法/)).not.toBeInTheDocument();
});

it("links a season to its separate TMDB broadcast source when provided", async () => {
  const season: FollowSeasonResult = {
    seasonNumber: 5,
    name: "积木世界的童话故事",
    status: "complete",
    aired: 52,
    owned: 52,
    missing: [],
    nextEpisode: null,
    scheduleSource: { tmdbId: 210723, seasonNumber: 1 },
  };
  const { rerender } = render(FollowSeasonRow, { props: { season } });
  const sourceLink = screen.getByRole("link", { name: /^积木世界的童话故事的补充播出资料 · TMDB$/ });
  expect(sourceLink).toHaveAttribute("href", "https://www.themoviedb.org/tv/210723/season/1");
  expect(sourceLink).toHaveAttribute("target", "_blank");
  expect(sourceLink).toHaveAttribute("rel", "noopener noreferrer");

  await rerender({ season: { ...season, scheduleSource: undefined } });
  expect(screen.queryByRole("link", { name: /补充播出资料/ })).not.toBeInTheDocument();
});

it("returns to authentication on an expired administrator session without showing library data", async () => {
  const requireAuth = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ error: "unauthorized" }, 401)));
  render(FollowPage, { global: { plugins: [await setupRouter()], provide: { [APP_SERVICES]: { requireAuth } } } });
  await waitFor(() => expect(requireAuth).toHaveBeenCalledOnce());
  expect(screen.queryByRole("region", { name: "追更作品" })).not.toBeInTheDocument();
  expect(screen.queryByText("还没有开启追更的虚拟库")).not.toBeInTheDocument();
});

it("sends a manual season mapping for the selected Emby series", async () => {
  const fetchSpy = vi.fn(async (_url: string, init: RequestInit) =>
    init.method === "PUT" ? reply({ ok: true }, 202) : reply({ libraries: [library] }),
  );
  vi.stubGlobal("fetch", fetchSpy);
  render(FollowPage, {
    global: { plugins: [await setupRouter()], provide: { [APP_SERVICES]: { requireAuth: vi.fn() } } },
  });
  const card = (await screen.findByRole("heading", { name: "多季剧" })).closest("article")!;
  card.querySelector("details.follow-work-settings")?.setAttribute("open", "");
  await fireEvent.update(within(card).getByRole("combobox", { name: /Emby 第 1 季/ }), "3");
  await fireEvent.click(within(card).getByRole("button", { name: "保存分季" }));
  await waitFor(() =>
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/follow/libraries/one/mapping",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ itemId: "selected-series", localSeason: 1, tmdbSeason: 3 }),
      }),
    ),
  );
});

it("keeps the toggle off until the server confirms and links to the enabled library", async () => {
  const fetchSpy = vi
    .fn()
    .mockResolvedValueOnce(reply({ enabled: false }))
    .mockResolvedValueOnce(reply({ enabled: true }));
  vi.stubGlobal("fetch", fetchSpy);
  render(VirtualLibraryFollow, {
    props: { libraryId: "one", requireAuth: vi.fn() },
    global: { plugins: [await setupRouter()] },
  });
  expect(screen.queryByRole("link", { name: "查看追更" })).not.toBeInTheDocument();
  await fireEvent.click(await screen.findByRole("button", { name: "开启追更" }));
  expect(await screen.findByRole("link", { name: "查看追更" })).toHaveAttribute("href", "/login/follow?library=one");
  expect(fetchSpy).toHaveBeenLastCalledWith(
    "/api/follow/libraries/one",
    expect.objectContaining({ method: "PUT", body: JSON.stringify({ enabled: true }) }),
  );
});
