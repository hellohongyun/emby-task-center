import { fireEvent, render, screen } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import type { TencentAnimeItem, TencentMatchCandidate } from "@emby-task-center/contracts/tencent-anime";
import TencentAnimeMatch from "./TencentAnimeMatch.vue";

const item = {
  id: "film123",
  title: "动漫电影",
  match: { targetType: "series", libraryItemId: 22, season: 1, episodeOffset: 0 },
} as TencentAnimeItem;
const movie: TencentMatchCandidate = {
  libraryItemId: 7,
  title: "动漫电影",
  embyItemId: "movie7",
  year: 2026,
  tmdbId: 77,
  rootName: "电影",
  mediaType: "movie",
  seasons: [],
};
const series: TencentMatchCandidate = { ...movie, libraryItemId: 22, title: "剧集候选", mediaType: "tv", seasons: [1] };

describe("Tencent explicit movie mapping", () => {
  it("isolates movie selection from a previously selected series and retains drafts across type switches", async () => {
    const search = vi.fn((_q: string, type?: string) => Promise.resolve(type === "movie" ? [movie, series] : [series]));
    const save = vi.fn().mockResolvedValue(true);
    render(TencentAnimeMatch, { props: { item, busy: false, search, save } });
    await fireEvent.update(screen.getByLabelText("关联目标类型"), "movie");
    await screen.findByRole("option", { name: /动漫电影.*2026/ });
    expect(search).toHaveBeenCalledWith("动漫电影", "movie");
    expect(screen.getByRole("button", { name: "保存电影关联" })).toBeDisabled();
    expect(screen.getByLabelText("对应分季")).not.toBeVisible();
    const movieOptions = screen.getByLabelText("对应 Emby 电影").querySelectorAll("option");
    expect([...movieOptions].some((option) => option.value === "22")).toBe(false);
    await fireEvent.update(screen.getByLabelText("对应 Emby 电影"), "7");
    await fireEvent.update(screen.getByLabelText("关联目标类型"), "series");
    expect(screen.getByLabelText("Emby 作品")).toHaveValue("22");
    await fireEvent.update(screen.getByLabelText("关联目标类型"), "movie");
    expect(screen.getByLabelText("对应 Emby 电影")).toHaveValue("7");
    await fireEvent.submit(screen.getByRole("button", { name: "保存电影关联" }).closest("form")!);
    expect(save).toHaveBeenCalledWith("film123", {
      mode: "manual",
      targetType: "movie",
      libraryItemId: 7,
      episodeOffset: 0,
    });
  });

  it("restores a saved movie association and sends no movie fields when resetting to auto", async () => {
    const save = vi.fn().mockResolvedValue(true);
    render(TencentAnimeMatch, {
      props: {
        item: {
          ...item,
          match: { ...item.match, targetType: "movie", libraryItemId: 7, title: "已保存电影", season: null },
        },
        busy: false,
        search: vi.fn().mockResolvedValue([]),
        save,
      },
    });
    expect(screen.getByLabelText("关联目标类型")).toHaveValue("movie");
    expect(screen.getByLabelText("对应 Emby 电影")).toHaveValue("7");
    await fireEvent.click(screen.getByRole("button", { name: "恢复自动匹配" }));
    expect(save).toHaveBeenCalledWith("film123", { mode: "auto", episodeOffset: 0 });
    expect(screen.getByLabelText("Emby 作品")).not.toHaveValue("7");
  });
});
