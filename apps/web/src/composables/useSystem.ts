import { getCurrentScope, onScopeDispose, ref } from "vue";
import { fetchJsonWithTimeout } from "./request-timeout";

export interface SystemStatus {
  rootCount: number;
  lastScanAt: string | null;
  serverTime: string;
  serverTimezone?: string;
}
export function useSystem(requireAuth: () => void, fetchImpl: typeof fetch = fetch) {
  const status = ref<SystemStatus | null>(null);
  const loading = ref(false);
  const error = ref("");
  let controller: AbortController | undefined;
  let stopped = false;
  function cancel() {
    controller?.abort();
    controller = undefined;
    loading.value = false;
  }
  if (getCurrentScope())
    onScopeDispose(() => {
      stopped = true;
      cancel();
    });
  async function load() {
    if (stopped) return;
    cancel();
    const current = (controller = new AbortController());
    const active = () => !stopped && controller === current;
    loading.value = true;
    error.value = "";
    try {
      const { response, body } = await fetchJsonWithTimeout<SystemStatus>(fetchImpl, "/api/system/status", {
        credentials: "include",
        signal: current.signal,
      });
      if (!active()) return;
      if (response.status === 401) {
        requireAuth();
        return;
      }
      if (!response.ok || !body) throw new Error("invalid system status");
      status.value = body;
    } catch {
      if (active()) error.value = "无法读取系统状态，请稍后重试。";
    } finally {
      if (active()) {
        current.abort();
        controller = undefined;
        loading.value = false;
      }
    }
  }
  return { status, loading, error, load, cancel };
}
