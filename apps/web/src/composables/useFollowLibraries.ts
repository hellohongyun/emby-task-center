import type { FollowLibrary, FollowMappingInput, FollowMatchInput } from "@emby-task-center/contracts/follow";
import { onMounted, onScopeDispose, ref } from "vue";
import { virtualLibraryRequests } from "./virtual-library-requests";

export function isChecking(library: FollowLibrary) {
  return library.state === "queued" || library.state === "checking";
}

const checkPollingMs = 2_500;
const idlePollingMs = 30_000;
const fastWaitMs = 90_000;

export function useFollowLibraries(requireAuth: () => void) {
  const libraries = ref<FollowLibrary[]>([]);
  const loading = ref(false);
  const loaded = ref(false);
  const saving = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let readVersion = 0;
  let fastUntil = 0;
  const authRequired = () => {
    stopped = true;
    clearTimeout(timer);
    requireAuth();
  };
  const reads = virtualLibraryRequests(authRequired, "/api/follow/libraries");
  const writes = virtualLibraryRequests(authRequired, "/api/follow/libraries");
  onScopeDispose(() => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  });

  async function load(afterMutation = false) {
    clearTimeout(timer);
    if (stopped || document.hidden || saving.value || (loading.value && !afterMutation)) return;
    const version = ++readVersion;
    const result = await reads.run<{ libraries: FollowLibrary[] }>("read", loading, "");
    if (stopped || version !== readVersion || saving.value) return;
    if (result) {
      if (!libraries.value.some(isChecking) && result.libraries.some(isChecking)) fastUntil = Date.now() + fastWaitMs;
      libraries.value = result.libraries;
      loaded.value = true;
    }
    if (!document.hidden) {
      const fast = libraries.value.some(isChecking) && Date.now() < fastUntil;
      timer = setTimeout(load, fast ? checkPollingMs : idlePollingMs);
    }
  }

  function onVisibilityChange() {
    if (document.hidden) clearTimeout(timer);
    else void load();
  }

  onMounted(() => {
    document.addEventListener("visibilitychange", onVisibilityChange);
    void load();
  });

  async function mutate(
    id: string,
    action: "refresh" | "mapping" | "match",
    data?: FollowMappingInput | FollowMatchInput,
  ) {
    if (stopped || saving.value) return false;
    clearTimeout(timer);
    const result = await writes.run<{ ok: boolean }>("write", saving, `/${encodeURIComponent(id)}/${action}`, {
      method: action === "refresh" ? "POST" : "PUT",
      body: data ? JSON.stringify(data) : undefined,
    });
    if (result?.ok) {
      const library = libraries.value.find((entry) => entry.id === id);
      if (library) library.state = "queued";
      fastUntil = Date.now() + fastWaitMs;
    }
    void load(true);
    return result?.ok === true;
  }

  return { libraries, loading, loaded, saving, readError: reads.error, writeError: writes.error, load, mutate };
}
