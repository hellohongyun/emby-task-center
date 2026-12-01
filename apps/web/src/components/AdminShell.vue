<script setup lang="ts">
import { computed, watch } from "vue";
import { RouterView, useRoute, useRouter } from "vue-router";

import AppHeader from "./AppHeader.vue";
import AuthSplash from "./AuthSplash.vue";
import LoginGate from "./LoginGate.vue";
import LoginLocked from "./LoginLocked.vue";
import MobileNav from "./MobileNav.vue";
import SidebarNav from "./SidebarNav.vue";
import { useAdminSession } from "../composables/useAdminSession";
import { provideAccessMode } from "../composables/useAccessMode";
import { useIntegrations } from "../composables/useIntegrations";
import { useLibrary } from "../composables/useLibrary";
import { resetPortalSession } from "../composables/usePortalSession";
import { useSystem } from "../composables/useSystem";
import { pathForView, viewFromRoute } from "../router";
import { provideAppServices, type AppServices } from "../state/app-services";
import type { AppView } from "../types";

const route = useRoute();
const router = useRouter();
const view = computed<AppView>(() => viewFromRoute(route));
function goToView(next: AppView): void {
  if (next === view.value) return;
  void router.push(pathForView(next));
}
const {
  authRequired,
  authChecking,
  lockRemaining,
  lockChecking,
  error,
  checkError,
  load: loadSession,
  login,
  refreshLockStatus,
  logout,
  requireAuth,
} = useAdminSession();
const access = provideAccessMode(requireAuth);
const { memberMode } = access;
watch([memberMode, view], ([isMemberMode, currentView]) => {
  if (!isMemberMode && currentView === "cardKeys") void router.replace(pathForView("submissions"));
});

/** 管理端退出：同时清理公开门户的会话状态，避免回到公开页仍显示上一账号。 */
async function handleLogout() {
  resetPortalSession();
  await logout();
}
const library = useLibrary({ requireAuth });
const system = useSystem(requireAuth);
const integrations = useIntegrations(requireAuth);

watch(
  [authRequired, authChecking, checkError],
  ([required, checking, unavailable]) => {
    if (!required && !checking && !unavailable) {
      void access.load();
      void integrations.load();
    }
  },
  { immediate: true },
);
watch(authRequired, (required) => {
  if (required) {
    system.cancel();
    integrations.cancel();
    void refreshLockStatus();
  }
});
function handleLockExpired() {
  lockRemaining.value = 0;
  void refreshLockStatus();
}

const services: AppServices = {
  library,
  system,
  integrations,
  requireAuth,
  ui: {
    authChecking,
    authRequired,
    lockChecking,
    lockRemaining,
    goToView,
    handleLogout,
    handleLockExpired,
  },
};
provideAppServices(services);
</script>

<template>
  <AuthSplash
    v-if="authChecking || checkError || (authRequired && lockChecking)"
    :error="checkError"
    @retry="loadSession"
  />
  <LoginLocked
    v-else-if="authRequired && lockRemaining > 0"
    :retry-after-seconds="lockRemaining"
    @unlock="handleLockExpired"
  />
  <LoginGate v-else-if="authRequired" :login="login" :error="error" />
  <div v-else class="app-shell">
    <SidebarNav :view="view" :member-mode="memberMode" @view="goToView" @logout="handleLogout" />
    <div class="workspace">
      <AppHeader :view="view" :member-mode="memberMode" @system="goToView('system')" />
      <main class="main-content">
        <RouterView v-if="view !== 'cardKeys' || (access.ready.value && memberMode)" />
      </main>
    </div>

    <MobileNav :view="view" :member-mode="memberMode" @view="goToView" @logout="handleLogout" />
  </div>
</template>
