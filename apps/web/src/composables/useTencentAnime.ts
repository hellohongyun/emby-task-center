import { computed, onScopeDispose, reactive, ref, watch } from "vue";
import type {
  TencentAnimeCatalog,
  TencentAnimeMatchInput,
  TencentAnimeSettings,
  TencentAvailabilityStatus,
  TencentBoard,
  TencentCategory,
  TencentMatchCandidate,
} from "@emby-task-center/contracts/tencent-anime";
import { fetchJsonWithTimeout } from "./request-timeout";

export function useTencentAnime(requireAuth: () => void) {
  const catalog = ref<TencentAnimeCatalog | null>(null);
  const filters = reactive<{
    category: TencentCategory;
    board: TencentBoard | "all";
    scope: "current" | "all";
    status: TencentAvailabilityStatus | "all";
    q: string;
    page: number;
    pageSize: number;
  }>({
    category: "anime",
    board: "all",
    scope: "current",
    status: "all",
    q: "",
    page: 1,
    pageSize: 24,
  });
  const loading = ref(false);
  const busy = ref(false);
  const error = ref("");
  const notice = ref("");
  const controller = new AbortController();
  let readController: AbortController | undefined;
  const acceptedQuery = ref("");
  const acceptedCategory = ref<TencentCategory>("anime");
  const categoryCurrent = computed(() => !!catalog.value && acceptedCategory.value === filters.category);
  const queryString = () =>
    new URLSearchParams(Object.entries(filters).map(([key, value]) => [key, String(value)])).toString();
  const resultsCurrent = computed(() => !!catalog.value && acceptedQuery.value === queryString());
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  async function request<T>(path = "", init?: RequestInit): Promise<T> {
    const result = await fetchJsonWithTimeout<T & { error?: string }>(
      fetch,
      `/api/tencent-anime${path}`,
      {
        credentials: "include",
        ...init,
        signal: init?.signal ? AbortSignal.any([controller.signal, init.signal]) : controller.signal,
      },
      20_000,
      true,
    );
    if (result.response.status === 401) requireAuth();
    if (!result.response.ok || !result.body) throw new Error(result.body?.error ?? "request_failed");
    return result.body;
  }

  function schedule() {
    clearTimeout(timer);
    const pending = catalog.value?.items.some(
      (item) =>
        ["unknown", "needs_review", "waiting"].includes(item.availability.status) ||
        item.availability.pendingEpisodes?.length,
    );
    if (!disposed) timer = setTimeout(() => void load(true), catalog.value?.syncing ? 2500 : pending ? 10_000 : 60_000);
  }

  async function load(quiet = false) {
    if (disposed || (quiet && loading.value)) return;
    clearTimeout(timer);
    readController?.abort();
    const reading = new AbortController();
    readController = reading;
    const current = ++revision;
    if (!quiet) {
      loading.value = true;
      error.value = "";
    }
    const query = queryString();
    try {
      const data = await request<TencentAnimeCatalog>(`?${query}`, { signal: reading.signal });
      if (!disposed && current === revision) {
        if ((data.category ?? "anime") !== filters.category) throw new Error("category_mismatch");
        const lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
        if (filters.page > lastPage) {
          filters.page = lastPage;
          return;
        }
        catalog.value = data;
        acceptedQuery.value = query;
        acceptedCategory.value = filters.category;
        error.value = "";
      }
    } catch {
      if (!disposed && current === revision) error.value = "无法读取腾讯视频数据，请检查连接后重试。已有数据已保留。";
    } finally {
      if (current === revision && !disposed) {
        loading.value = false;
        schedule();
      }
    }
  }

  async function mutate(path: string, method: string, body?: unknown) {
    if (busy.value) return false;
    busy.value = true;
    error.value = "";
    notice.value = "";
    try {
      await request(path, {
        method,
        headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (disposed) return false;
      notice.value = path === "/sync" ? "已请求同步，榜单和作品资料将分批更新。" : "已保存。";
      await load();
      return true;
    } catch {
      if (!disposed) error.value = "操作未完成，请重新读取数据后重试。";
      return false;
    } finally {
      if (!disposed) busy.value = false;
    }
  }

  async function candidates(q: string, mediaType: "tv" | "movie" = "tv"): Promise<TencentMatchCandidate[]> {
    return (await request<{ items: TencentMatchCandidate[] }>(`/candidates?${new URLSearchParams({ q, mediaType })}`))
      .items;
  }

  watch(
    () => filters.category,
    () => {
      filters.board = "all";
      filters.status = "all";
      filters.q = "";
      filters.page = 1;
    },
    { flush: "sync" },
  );
  watch(
    () => [filters.board, filters.scope, filters.status, filters.q],
    () => {
      filters.page = 1;
    },
    { flush: "sync" },
  );
  watch(
    () => ({ ...filters }),
    () => void load(),
  );
  onScopeDispose(() => {
    disposed = true;
    revision++;
    controller.abort();
    readController?.abort();
    clearTimeout(timer);
  });
  return {
    catalog,
    resultsCurrent,
    categoryCurrent,
    filters,
    loading,
    busy,
    error,
    notice,
    load,
    candidates,
    sync: () => mutate("/sync", "POST"),
    saveSettings: (settings: TencentAnimeSettings) => mutate("/settings", "PUT", settings),
    setMatch: (id: string, input: TencentAnimeMatchInput) =>
      mutate(`/${encodeURIComponent(id)}/match?${new URLSearchParams({ category: filters.category })}`, "PUT", input),
  };
}
