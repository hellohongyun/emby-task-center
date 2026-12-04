import type { FollowEpisodeDetail, FollowEpisodePage } from "@emby-task-center/contracts/follow";
import { fireEvent, render, screen, waitFor } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import FollowEpisodeDetails from "./FollowEpisodeDetails.vue";

const ownedEpisode: FollowEpisodeDetail = {
  kind: "catalog",
  number: 42,
  title: "战斗开始",
  airDate: "2005-07-26",
  status: "owned",
  files: [
    {
      name: "死神.S03E42.strm",
      localSeason: 3,
      number: 42,
      endNumber: null,
      match: "alternate_order",
    },
  ],
};
const outsideEpisode: FollowEpisodeDetail = {
  kind: "local",
  file: { name: "魔幻猪猡纪.S01E21.strm", localSeason: 1, number: 21, endNumber: null },
  reason: "outside_catalog",
};
const missingEpisode: FollowEpisodeDetail = {
  kind: "catalog",
  number: 43,
  title: "继续追寻",
  airDate: "2005-08-02",
  status: "missing",
  files: [],
};
const undatedEpisode: FollowEpisodeDetail = {
  kind: "catalog",
  number: 295,
  title: "第 295 集",
  airDate: null,
  status: "unknown_air_date",
  files: [],
};

function page(rows: FollowEpisodeDetail[], offset = 0, total = rows.length, checkedAt?: string): Response {
  const result: FollowEpisodePage = { rows, total, offset, limit: 40, checkedAt };
  return Response.json(result);
}

function requestUrl(input: RequestInfo | URL): URL {
  return new URL(String(input), "https://test.local");
}

async function changeExpanded(details: HTMLDetailsElement, open: boolean) {
  details.open = open;
  await fireEvent(details, new Event("toggle"));
}

afterEach(() => vi.unstubAllGlobals());

describe("follow episode details", () => {
  it("reads lazily and displays canonical episode details and the alternate Emby position", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(page([ownedEpisode]));
    vi.stubGlobal("fetch", fetch);
    const { container } = render(FollowEpisodeDetails, {
      props: { libraryId: "library-1", workKey: "tv:30984", season: 1, label: "本篇分集明细" },
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByLabelText("本篇分集明细")).toBeVisible();
    await changeExpanded(container.querySelector("details")!, true);

    expect(await screen.findByText("E42 · 战斗开始")).toBeVisible();
    expect(screen.getByText("死神.S03E42.strm")).toBeVisible();
    expect(screen.getByText("Emby S03E42 · 替代分季顺序")).toBeVisible();
    expect(screen.getByText("2005-07-26")).toHaveAttribute("datetime", "2005-07-26");
    const url = requestUrl(fetch.mock.calls[0]![0]);
    expect(url.pathname).toBe("/api/follow/libraries/library-1/episodes");
    expect(Object.fromEntries(url.searchParams)).toEqual({ work: "tv:30984", season: "1", offset: "0", filter: "all" });
  });

  it("appends subsequent pages and resets the offset when switching filters", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const { searchParams } = requestUrl(input);
      const offset = Number(searchParams.get("offset"));
      if (searchParams.get("filter") === "missing") return page([missingEpisode]);
      if (searchParams.get("filter") === "unknown_air_date") return page([undatedEpisode]);
      if (searchParams.get("filter") === "unresolved") return page([outsideEpisode]);
      return offset ? page([outsideEpisode], offset, 2) : page([ownedEpisode], 0, 2);
    });
    vi.stubGlobal("fetch", fetch);
    const { container } = render(FollowEpisodeDetails, {
      props: { libraryId: "library-1", workKey: "tv:30984", season: 1, label: "本篇分集明细" },
    });
    await changeExpanded(container.querySelector("details")!, true);
    await fireEvent.click(await screen.findByRole("button", { name: "加载更多" }));

    expect(await screen.findByText("魔幻猪猡纪.S01E21.strm")).toBeVisible();
    expect(screen.getByText("死神.S03E42.strm")).toBeVisible();
    expect(requestUrl(fetch.mock.calls.slice(-1)[0]![0]).searchParams.get("offset")).toBe("1");
    await fireEvent.click(screen.getByRole("button", { name: "缺集" }));
    expect(await screen.findByText("E43 · 继续追寻")).toBeVisible();
    expect(screen.queryByText("死神.S03E42.strm")).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "日期未知" }));
    expect(await screen.findByText("E295 · 第 295 集")).toBeVisible();
    expect(screen.getByText("播出日期未知")).toBeVisible();
    expect(screen.queryByText("E43 · 继续追寻")).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "目录外与待核验" }));
    expect(await screen.findByText("Emby S01E21")).toBeVisible();
    expect(screen.getByText("目录外")).toBeVisible();
    expect(screen.queryByText("E295 · 第 295 集")).not.toBeInTheDocument();
    expect(requestUrl(fetch.mock.calls.slice(-1)[0]![0]).searchParams.get("offset")).toBe("0");
  });

  it("retries transient failures and refreshes an open disclosure with the next checked snapshot", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ message: "暂时无法读取分集明细" }, { status: 503 }))
      .mockResolvedValueOnce(page([missingEpisode]))
      .mockResolvedValueOnce(page([ownedEpisode]));
    vi.stubGlobal("fetch", fetch);
    const { container, rerender } = render(FollowEpisodeDetails, {
      props: {
        libraryId: "library-1",
        workKey: "tv:30984",
        season: 1,
        label: "本篇分集明细",
        checkedAt: "2026-01-02T03:00:00Z",
      },
    });
    await changeExpanded(container.querySelector("details")!, true);
    expect(await screen.findByRole("alert")).toHaveTextContent("暂时无法读取分集明细");
    await fireEvent.click(screen.getByRole("button", { name: "重试读取明细" }));
    expect(await screen.findByText("E43 · 继续追寻")).toBeVisible();
    await rerender({ checkedAt: "2026-01-02T03:10:00Z" });
    expect(await screen.findByText("E42 · 战斗开始")).toBeVisible();
    expect(screen.queryByText("E43 · 继续追寻")).not.toBeInTheDocument();
  });

  it("restarts pagination when a check completes between detail pages", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(page([ownedEpisode], 0, 2, "2026-01-02T03:00:00Z"))
      .mockResolvedValueOnce(page([outsideEpisode], 1, 2, "2026-01-02T03:05:00Z"))
      .mockResolvedValueOnce(page([missingEpisode], 0, 1, "2026-01-02T03:05:00Z"));
    vi.stubGlobal("fetch", fetch);
    const { container } = render(FollowEpisodeDetails, {
      props: { libraryId: "library-1", workKey: "tv:30984", season: 1, label: "本篇分集明细" },
    });
    await changeExpanded(container.querySelector("details")!, true);
    await fireEvent.click(await screen.findByRole("button", { name: "加载更多" }));

    expect(await screen.findByText("E43 · 继续追寻")).toBeVisible();
    expect(screen.queryByText("魔幻猪猡纪.S01E21.strm")).not.toBeInTheDocument();
    expect(screen.queryByText("E42 · 战斗开始")).not.toBeInTheDocument();
    expect(requestUrl(fetch.mock.calls[2]![0]).searchParams.get("offset")).toBe("0");
  });

  it("aborts when collapsed and reads new details on reopening an unassigned disclosure", async () => {
    let signal: AbortSignal | null | undefined;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementationOnce(async (_request, options) => {
        signal = options?.signal;
        return new Promise<Response>(() => undefined);
      })
      .mockResolvedValueOnce(page([outsideEpisode]));
    vi.stubGlobal("fetch", fetch);
    const { container } = render(FollowEpisodeDetails, {
      props: { libraryId: "library-1", workKey: "tv:30984", season: "unassigned", label: "死神未归季文件" },
    });
    const details = container.querySelector("details")!;
    await changeExpanded(details, true);
    await waitFor(() => expect(signal).toBeDefined());
    await changeExpanded(details, false);
    expect(signal?.aborted).toBe(true);
    await changeExpanded(details, true);
    expect(await screen.findByText("魔幻猪猡纪.S01E21.strm")).toBeVisible();
    expect(screen.queryByRole("group", { name: "分集明细筛选" })).not.toBeInTheDocument();
    expect(requestUrl(fetch.mock.calls.slice(-1)[0]![0]).searchParams.get("season")).toBe("unassigned");
  });
});
