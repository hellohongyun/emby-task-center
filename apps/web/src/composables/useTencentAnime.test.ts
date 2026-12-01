import { effectScope, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defaultTencentAnimeSettings,
  type TencentAnimeCatalog,
  type TencentAnimeItem,
} from "@emby-task-center/contracts/tencent-anime";
import { useTencentAnime } from "./useTencentAnime";

function payload(total = 0): TencentAnimeCatalog {
  return {
    items: [],
    total,
    page: 1,
    pageSize: 24,
    boards: [],
    settings: { ...defaultTencentAnimeSettings },
    syncing: false,
  };
}
const scopes: ReturnType<typeof effectScope>[] = [];
function setup() {
  const scope = effectScope();
  scopes.push(scope);
  const requireAuth = vi.fn();
  return { state: scope.run(() => useTencentAnime(requireAuth))!, scope, requireAuth };
}
afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Tencent anime requests", () => {
  it("passes category explicitly and isolates late category responses and previous filters", async () => {
    let resolveOld!: (response: Response) => void;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ...payload(2), category: "anime" }))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValue(Response.json({ ...payload(3), category: "variety" }));
    vi.stubGlobal("fetch", fetchMock);
    const { state } = setup();
    await state.load();
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("category=anime");
    state.filters.q = "动漫词";
    state.filters.status = "missing_season";
    state.filters.category = "movie";
    await nextTick();
    expect(state.categoryCurrent.value).toBe(false);
    expect(state.filters.q).toBe("");
    expect(state.filters.status).toBe("all");
    state.filters.category = "variety";
    await nextTick();
    await vi.waitFor(() => expect(state.catalog.value?.total).toBe(3));
    resolveOld(Response.json({ ...payload(99), category: "movie" }));
    await Promise.resolve();
    expect(state.catalog.value?.category).toBe("variety");
    expect(state.categoryCurrent.value).toBe(true);
  });
  it("rejects an anime response for a movie request instead of showing mismatched category data", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(payload(9))));
    const { state } = setup();
    state.filters.category = "movie";
    await nextTick();
    await vi.waitFor(() => expect(state.error.value).not.toBe(""));
    expect(state.catalog.value).toBeNull();
  });
  it("cancels a slow board read and accepts only the final board after rapid tab changes", async () => {
    let resolveHot!: (value: Response) => void;
    let hotSignal: AbortSignal | undefined;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce((_url, init) => {
        hotSignal = init.signal;
        return new Promise((resolve) => {
          resolveHot = resolve;
        });
      })
      .mockResolvedValue(Response.json(payload(3)));
    vi.stubGlobal("fetch", fetchMock);
    const { state } = setup();
    state.filters.board = "hot";
    await nextTick();
    state.filters.board = "rising";
    await nextTick();
    await vi.waitFor(() => expect(state.catalog.value?.total).toBe(3));
    expect(hotSignal?.aborted).toBe(true);
    expect(state.resultsCurrent.value).toBe(true);
    resolveHot(Response.json(payload(99)));
    await Promise.resolve();
    expect(state.catalog.value?.total).toBe(3);
    expect(state.filters.board).toBe("rising");
    expect(state.error.value).toBe("");
  });
  it("lets a foreground refresh replace the old polling deadline instead of competing with it", async () => {
    vi.useFakeTimers();
    let resolveRefresh!: (value: Response) => void;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(payload(1)))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRefresh = resolve;
          }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const { state } = setup();
    await state.load();
    await vi.advanceTimersByTimeAsync(59_000);
    const refresh = state.load();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    resolveRefresh(Response.json(payload(2)));
    await refresh;
    expect(state.catalog.value?.total).toBe(2);
    expect(state.error.value).toBe("");
  });
  it("marks retained results as belonging to old filters until the latest query succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(payload(12)))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(Response.json(payload(2)));
    vi.stubGlobal("fetch", fetchMock);
    const { state } = setup();
    await state.load();
    expect(state.resultsCurrent.value).toBe(true);
    state.filters.status = "missing_season";
    expect(state.resultsCurrent.value).toBe(false);
    await nextTick();
    await vi.waitFor(() => expect(state.error.value).not.toBe(""));
    expect(state.catalog.value?.total).toBe(12);
    expect(state.resultsCurrent.value).toBe(false);
    await state.load();
    expect(state.resultsCurrent.value).toBe(true);
    expect(state.catalog.value?.total).toBe(2);
  });
  it("automatically refreshes unresolved verification results without a button click", async () => {
    vi.useFakeTimers();
    const unresolved = { ...payload(1), items: [{ availability: { status: "unknown" } } as TencentAnimeItem] };
    const complete = { ...payload(1), items: [{ availability: { status: "missing_episodes" } } as TencentAnimeItem] };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(Response.json(unresolved)).mockResolvedValue(Response.json(complete)),
    );
    const { state } = setup();
    await state.load();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.catalog.value?.items[0]?.availability.status).toBe("missing_episodes");
  });
  it("requests movie candidates with an explicit media type", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ items: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { state } = setup();
    await state.candidates("剧场版", "movie");
    const url = String(fetchMock.mock.calls[0]?.[0]);
    const params = new URL(`http://localhost${url}`).searchParams;
    expect(params.get("mediaType")).toBe("movie");
    expect(params.get("q")).toBe("剧场版");
  });
  it("returns to the last valid page when a filtered catalog shrinks", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        Response.json({
          ...payload(1),
          page: new URL(`http://localhost${url}`).searchParams.get("page") === "3" ? 3 : 1,
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { state } = setup();
    state.filters.page = 3;
    await nextTick();
    await vi.waitFor(() => expect(state.catalog.value?.page).toBe(1));
    expect(state.filters.page).toBe(1);
  });
  it("preserves last valid data on failure and requests all retained titles", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(payload(12)))
      .mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const { state } = setup();
    await state.load();
    state.filters.scope = "all";
    await nextTick();
    await vi.waitFor(() => expect(state.error.value).toContain("已有数据已保留"));
    expect(state.catalog.value?.total).toBe(12);
    expect(String(fetchMock.mock.calls[fetchMock.mock.calls.length - 1]?.[0])).toContain("scope=all");
  });

  it("rejects late loads after a newer filter response", async () => {
    let resolveOld!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveOld = resolve;
            }),
        )
        .mockResolvedValue(Response.json(payload(2))),
    );
    const { state } = setup();
    const old = state.load();
    state.filters.board = "hot";
    await nextTick();
    await vi.waitFor(() => expect(state.catalog.value?.total).toBe(2));
    resolveOld(Response.json(payload(99)));
    await old;
    expect(state.catalog.value?.total).toBe(2);
  });

  it("aborts requests and timers when disposed", async () => {
    let signal!: AbortSignal;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url, init) => {
        signal = init.signal;
        return new Promise(() => {});
      }),
    );
    const { state, scope } = setup();
    const loading = state.load();
    scope.stop();
    await loading;
    expect(signal.aborted).toBe(true);
    expect(state.catalog.value).toBeNull();
    expect(state.error.value).toBe("");
  });

  it("expires authentication on 401 without treating the response as a catalog", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "unauthorized" }, { status: 401 })));
    const { state, requireAuth } = setup();
    await state.load();
    expect(requireAuth).toHaveBeenCalledOnce();
    expect(state.catalog.value).toBeNull();
  });

  it("posts a single sync while busy and reloads persisted settings", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(payload()));
    vi.stubGlobal("fetch", fetchMock);
    const { state } = setup();
    await Promise.all([state.sync(), state.sync()]);
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/tencent-anime/sync")).toHaveLength(1);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
    await state.saveSettings({ ...defaultTencentAnimeSettings, enabled: false });
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => url === "/api/tencent-anime/settings" && JSON.parse(init.body).enabled === false,
      ),
    ).toBe(true);
  });
});
