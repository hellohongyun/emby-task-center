import { describe, expect, it, vi } from "vitest";
import { createTencentSource } from "./source";
import { TencentRankSnapshotChangedError } from "./rank-source";
import { chartFrame, chartTerminal, type Chart } from "../../../../tests/fixtures/tencent-ranks";

function fixture() {
  let suffix = "v1",
    clock = 1000;
  const bodies: Array<Record<string, unknown>> = [];
  let change: (frame: ReturnType<typeof chartFrame>, board: Chart, page: number) => unknown = (frame) => frame;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    const filter = new URLSearchParams(body.filterValue),
      sub = filter.get("rankSub");
    if (!sub) return Response.json(chartFrame("hot", 0, 30, 35, { suffix }));
    const board = sub.split("-")[0] as Chart,
      page = body.hotPageNum;
    const total = { hot: 35, rising: 10, upcoming: 2 }[board];
    const frame = page * 30 >= total ? chartTerminal() : chartFrame(board, page, 30, total, { suffix });
    return Response.json(change(frame, board, page));
  });
  return {
    bodies,
    fetcher,
    source: createTencentSource({ fetch: fetcher, now: () => clock }),
    mutate: (fn: typeof change) => {
      change = fn;
    },
    advance: () => {
      clock += 300001;
      suffix = "v2";
    },
  };
}
describe("official native anime rank source", () => {
  it("discovers IDs dynamically, reads the full multi-page board and confirms the empty ending", async () => {
    const { source, bodies } = fixture();
    const entries = await source.fetchBoard("hot");
    expect(entries).toHaveLength(35);
    expect(entries[30]).toMatchObject({ rank: 31, title: "榜单动漫31" });
    expect(bodies.map((body) => body.filterValue)).toEqual([
      "",
      "rankMain=fixture-anime",
      "rankMain=fixture-anime&rankSub=hot-v1",
      "rankMain=fixture-anime&rankSub=hot-v1",
      "rankMain=fixture-anime&rankSub=hot-v1",
      "rankMain=fixture-anime&rankSub=hot-v1",
    ]);
    expect(bodies.slice(2).map((body) => body.hotPageNum)).toEqual([0, 1, 2, 0]);
  });
  it("restarts the whole board once after a verified change and publishes only the stable second snapshot", async () => {
    const f = fixture();
    let firstReads = 0;
    f.mutate((frame, board, page) => {
      if (board === "hot" && page === 0 && ++firstReads > 1)
        [frame.data.hotRank.itemList[0], frame.data.hotRank.itemList[1]] = [
          frame.data.hotRank.itemList[1],
          frame.data.hotRank.itemList[0],
        ];
      return frame;
    });
    const entries = await f.source.fetchBoard("hot");
    expect(entries).toHaveLength(35);
    expect(entries[0]).toMatchObject({ id: "mzc00200qa0002", rank: 1 });
    expect(firstReads).toBe(4);
    expect(f.bodies.filter((body) => body.filterValue === "")).toHaveLength(2);
    expect(
      f.bodies.filter((body) => String(body.filterValue).includes("rankSub")).map((body) => body.hotPageNum),
    ).toEqual([0, 1, 2, 0, 0, 1, 2, 0]);
  });
  it("rejects continuously changing snapshots after at most one immediate restart", async () => {
    const f = fixture();
    let firstReads = 0;
    f.mutate((frame, board, page) => {
      if (board === "hot" && page === 0 && ++firstReads % 2 === 0)
        [frame.data.hotRank.itemList[0], frame.data.hotRank.itemList[1]] = [
          frame.data.hotRank.itemList[1],
          frame.data.hotRank.itemList[0],
        ];
      return frame;
    });
    await expect(f.source.fetchBoard("hot")).rejects.toBeInstanceOf(TencentRankSnapshotChangedError);
    expect(firstReads).toBe(4);
    expect(f.bodies.filter((body) => body.filterValue === "")).toHaveLength(2);
  });
  it("also restarts after a valid final comparison proves the declared total changed", async () => {
    const f = fixture();
    let firstReads = 0;
    f.mutate((frame, board, page) => {
      if (board === "hot" && page === 0 && ++firstReads === 2) frame.data.hotRank.totalNum = 36;
      return frame;
    });
    expect(await f.source.fetchBoard("hot")).toHaveLength(35);
    expect(firstReads).toBe(4);
  });
  it("uses each board's actual definition, shares only fresh configuration and rediscovers changed IDs", async () => {
    const f = fixture();
    expect(await f.source.fetchBoard("rising")).toHaveLength(10);
    expect(await f.source.fetchBoard("upcoming")).toHaveLength(2);
    expect(f.bodies.filter((body) => body.filterValue === "")).toHaveLength(1);
    f.advance();
    await f.source.fetchBoard("hot");
    expect(f.bodies.some((body) => body.filterValue === "rankMain=fixture-anime&rankSub=hot-v2")).toBe(true);
  });
  it.each([
    "duplicate",
    "truncated",
    "changed total",
    "foreign category",
    "wrong definition",
    "changed identity",
    "server error",
    "bad number",
  ])("rejects %s without publishing a partial or different board", async (kind) => {
    const f = fixture();
    f.mutate((frame, board, page) => {
      if (board !== "hot") return frame;
      const rank = frame.data.hotRank;
      if (kind === "duplicate" && page === 1) rank.itemList[0].doc.id = "mzc00200qa0001";
      if (kind === "truncated" && page === 1) rank.itemList.pop();
      if (kind === "changed total" && page === 1) rank.totalNum = 36;
      if (kind === "foreign category" && page === 0) rank.itemList[0].videoInfo.videoType = 2;
      if (kind === "wrong definition" && page === 0) rank.desc = "按过去24小时的搜索热度排序";
      if (kind === "changed identity" && page === 0) rank.filters.secondLine!.filterValue[0].paramVal = "other";
      if (kind === "server error") frame.data.errorCode = 500;
      if (kind === "bad number") rank.totalNum = -1;
      return frame;
    });
    await expect(f.source.fetchBoard("hot")).rejects.toThrow();
    expect(f.bodies.filter((body) => body.filterValue === "")).toHaveLength(1);
  });
  it("does not accept an unlabelled empty first page as a confirmed empty board", async () => {
    const f = fixture();
    f.mutate(() => chartTerminal());
    await expect(f.source.fetchBoard("rising")).rejects.toThrow("配置");
  });
  it("rejects a nonempty terminal page even when the declared first-page total was satisfied", async () => {
    const f = fixture();
    f.mutate((frame, board, page) => (board === "hot" && page === 2 ? chartFrame("hot", 0, 30, 1) : frame));
    await expect(f.source.fetchBoard("hot")).rejects.toThrow("结束页");
  });
  it("preserves HTTP and cancellation failures for the existing retry and history policy", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 503 }));
    const source = createTencentSource({ fetch: fetcher });
    await expect(source.fetchBoard("upcoming")).rejects.toThrow("503");
    expect(fetcher).toHaveBeenCalledOnce();
    const controller = new AbortController();
    controller.abort();
    const f = fixture();
    await expect(f.source.fetchBoard("hot", controller.signal)).rejects.toBeDefined();
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("does not restart when cancellation happens during the final comparison", async () => {
    const f = fixture(),
      controller = new AbortController();
    let firstReads = 0;
    f.mutate((frame, board, page) => {
      if (board === "hot" && page === 0 && ++firstReads === 2) {
        [frame.data.hotRank.itemList[0], frame.data.hotRank.itemList[1]] = [
          frame.data.hotRank.itemList[1],
          frame.data.hotRank.itemList[0],
        ];
        controller.abort();
      }
      return frame;
    });
    await expect(f.source.fetchBoard("hot", controller.signal)).rejects.toBeDefined();
    expect(firstReads).toBe(2);
    expect(f.bodies.filter((body) => body.filterValue === "")).toHaveLength(1);
  });
});
