import {
  computed,
  getCurrentScope,
  hasInjectionContext,
  inject,
  onScopeDispose,
  provide,
  ref,
  type InjectionKey,
} from "vue";
import { fetchJsonWithTimeout } from "./request-timeout";

export type AccessMode = "member" | "user";

interface AccessModeState {
  mode: AccessMode;
  embySyncReady?: boolean;
  embySync?: EmbySyncStatus;
  limitResults?: StreamLimitResult[];
}

export type EmbySyncWarning = "emby_server_changed" | "emby_directory_empty" | "emby_server_unverified";

export interface EmbySyncStatus {
  status:
    "not_configured" | "awaiting_confirmation" | "idle" | "running" | "success" | "failed" | "confirmation_required";
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  linked: number;
  adopted: number;
  skipped: number;
  unavailable: number;
  error: string | null;
  automaticEnabled?: boolean;
  awaitingFirstConfirmation?: boolean;
}

export interface StreamLimitResult {
  email: string;
  result: "cleared" | "unchanged" | "failed";
}

interface PreviewImpact {
  name?: string;
  email?: string;
  reason: string;
  streamLimit?: number;
}

export interface AccountPreview {
  previewToken: string;
  eligible: Array<{ email: string; embyUserId: string | null }>;
  excluded: PreviewImpact[];
  affected?: PreviewImpact[];
  warning?: EmbySyncWarning | null;
  unavailableCount?: number;
}

export interface ModePreview extends AccountPreview {
  mode: AccessMode;
  targetMode: AccessMode;
}

const accessModeKey: InjectionKey<ReturnType<typeof createAccessMode>> = Symbol("access-mode");

function createAccessMode(requireAuth?: () => void) {
  const mode = ref<AccessMode>("member");
  const ready = ref(false);
  const embySyncReady = ref(false);
  const embySync = ref<EmbySyncStatus | null>(null);
  const loading = ref(false);
  const error = ref("");
  const memberMode = computed(() => mode.value === "member");
  const needsEmbyConfirmation = computed(() => embySync.value?.awaitingFirstConfirmation ?? !embySyncReady.value);
  const controller = new AbortController();
  if (getCurrentScope()) onScopeDispose(() => controller.abort());
  let revision = 0;

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const { response, body } = await fetchJsonWithTimeout<T & { error?: string }>(
      fetch,
      path,
      { credentials: "include", ...init, signal: controller.signal },
      init?.method ? 90_000 : 15_000,
      true,
    );
    if (response.status === 401) requireAuth?.();
    if (!response.ok || !body) throw new Error(body?.error ?? "request_failed");
    return body;
  }

  function apply(state: AccessModeState) {
    if (state.mode !== "member" && state.mode !== "user") throw new Error("invalid_access_mode");
    mode.value = state.mode;
    ready.value = true;
    if (state.embySyncReady !== undefined) embySyncReady.value = state.embySyncReady;
    if (state.mode === "member" || state.embySync !== undefined) embySync.value = state.embySync ?? null;
  }

  async function load(quiet = false) {
    if (quiet && loading.value) return;
    const current = ++revision;
    if (!quiet) {
      error.value = "";
      loading.value = true;
    }
    try {
      const state = await request<AccessModeState>(requireAuth ? "/api/access-mode" : "/api/public/access-mode");
      if (current === revision) apply(state);
    } catch {
      if (!quiet && current === revision && !controller.signal.aborted) error.value = "无法读取访问模式，请重试。";
    } finally {
      if (!quiet && current === revision) loading.value = false;
    }
  }

  async function switchMode(preview: ModePreview, clearEmbyLimits: boolean) {
    const state = await request<AccessModeState>("/api/access-mode", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: preview.targetMode, previewToken: preview.previewToken, clearEmbyLimits }),
    });
    revision += 1;
    loading.value = false;
    error.value = "";
    apply(state);
    return state;
  }

  return {
    mode,
    memberMode,
    ready,
    embySyncReady,
    embySync,
    needsEmbyConfirmation,
    loading,
    error,
    load: () => load(),
    refresh: () => load(true),
    previewMode: (target: AccessMode) => request<ModePreview>(`/api/access-mode/preview?mode=${target}`),
    previewEmby: () => request<AccountPreview>("/api/access-mode/emby-preview"),
    switchMode,
  };
}

export function provideAccessMode(requireAuth?: () => void) {
  const access = createAccessMode(requireAuth);
  provide(accessModeKey, access);
  return access;
}

export function useAccessMode() {
  return (hasInjectionContext() ? inject(accessModeKey, null) : null) ?? createAccessMode();
}

export const embySyncWarnings: Record<EmbySyncWarning, string> = {
  emby_server_changed:
    "检测到 Emby 服务器已更换。确认后，仅继承能同时核对 Emby 用户 ID 和原 QQ 身份的绑定。其余旧绑定和历史会保留，相关用户的门户访问将暂停。请先核对服务器和预览名单。",
  emby_directory_empty: "Emby 返回空用户目录。现有绑定和门户权限已保留，请检查 Emby 连接后重新预览。",
  emby_server_unverified: "无法确认当前 Emby 的服务器身份。现有绑定和门户权限已保留，请检查 Emby 连接后重新预览。",
};

export function accountActionError(caught: unknown, fallback: string) {
  const reason = caught instanceof Error ? caught.message : "";
  const messages: Record<string, string> = {
    ...embySyncWarnings,
    invalid_preview_token: "预览已失效，请重新预览。",
    preview_required: "请先预览并确认名单。",
    preview_stale: "名单已改变，请重新预览。",
    stale_preview: "名单已改变，请重新预览。",
    access_preview_changed: "名单已改变，请重新预览。",
    emby_preview_required: "请先预览并确认 Emby 同步名单。",
    emby_import_unavailable: "目前无法读取 Emby 用户，请检查连接。",
    emby_import_failed: "导入 Emby 用户失败，请重新预览后重试。",
    emby_import_in_progress: "Emby 同步正在进行，请稍后重新预览。",
    member_mode_required: "请重新读取当前访问模式。",
    user_mode_required: "需在用户模式下导入，请重新读取当前访问模式。",
    emby_not_configured: "请先在系统设置连接 Emby。",
    emby_unavailable: "目前无法读取 Emby 用户，请稍后重试。",
    unauthorized: "登录已过期，请重新登录。",
  };
  return messages[reason] ?? fallback;
}
