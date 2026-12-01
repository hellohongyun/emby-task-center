import { getCurrentScope, onMounted, onScopeDispose, ref } from "vue";
import { createAdminAuthRequests } from "./admin-auth-requests";
import { fetchWithTimeout } from "./request-timeout";

interface Options {
  fetchImpl?: typeof fetch;
  autoLoad?: boolean;
}

export function useAdminSession(options: Options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const authRequired = ref(false);
  const authChecking = ref(true);
  const lockRemaining = ref(0);
  const lockChecking = ref(false);
  const error = ref("");
  const checkError = ref("");
  let stopped = false;
  let controller: AbortController | undefined;

  function cancelCheck() {
    controller?.abort();
    controller = undefined;
    authChecking.value = false;
    checkError.value = "";
  }

  function requireAuth() {
    if (stopped) return;
    cancelCheck();
    auth.invalidate();
    authRequired.value = true;
  }

  async function load() {
    if (stopped) return;
    controller?.abort();
    const current = (controller = new AbortController());
    const active = () => !stopped && controller === current;
    authChecking.value = true;
    checkError.value = "";
    try {
      const response = await fetchWithTimeout(fetchImpl, "/api/auth/session", {
        credentials: "include",
        signal: current.signal,
      });
      if (!active()) return;
      if (response.status === 401) requireAuth();
      else if (response.status === 204) authRequired.value = false;
      else throw new Error("session check failed");
    } catch {
      if (active()) checkError.value = "无法验证管理员会话，请重试。";
    } finally {
      if (active()) {
        controller = undefined;
        authChecking.value = false;
      }
    }
  }

  const auth = createAdminAuthRequests(
    fetchImpl,
    { authRequired, lockRemaining, lockChecking, error },
    cancelCheck,
    load,
  );
  const { refreshLockStatus, logout } = auth;
  async function login(password: string, username?: string) {
    cancelCheck();
    return (await auth.login(password, username)) && !checkError.value;
  }

  if (options.autoLoad !== false) onMounted(load);
  if (getCurrentScope())
    onScopeDispose(() => {
      stopped = true;
      cancelCheck();
      auth.stop();
    });

  return {
    authRequired,
    authChecking,
    lockRemaining,
    lockChecking,
    error,
    checkError,
    load,
    requireAuth,
    login,
    logout,
    refreshLockStatus,
  };
}
