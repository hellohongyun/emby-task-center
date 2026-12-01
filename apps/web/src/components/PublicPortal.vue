<script setup lang="ts">
import { SITE_BRAND_NAME } from "@emby-task-center/contracts/site-brand";
import SvgIcon from "@jamescoyle/vue-icon";
import {
  mdiHome,
  mdiAccountCircle,
  mdiCloudDownloadOutline,
  mdiLogout,
  mdiLibraryOutline,
  mdiMagnify,
  mdiPlaylistPlus,
} from "@mdi/js";
import { computed, defineAsyncComponent, onMounted, onBeforeUnmount } from "vue";

import PublicHomeView from "./PublicHomeView.vue";
import PublicLoginView from "./PublicLoginView.vue";
import PublicProfileView from "./PublicProfileView.vue";
import PublicLibraryView from "./PublicLibraryView.vue";
import PublicRequestsView from "./PublicRequestsView.vue";
import AnnouncementModal from "./AnnouncementModal.vue";
import AppVersion from "./AppVersion.vue";
import { memberStatusText, usePublicNavigation } from "../composables/usePublicNavigation";
import { usePortalSession } from "../composables/usePortalSession";
import { provideAccessMode } from "../composables/useAccessMode";

const Share115Workspace = defineAsyncComponent(() => import("./Share115Workspace.vue"));
const PublicVirtualLibraries = defineAsyncComponent(() => import("./PublicVirtualLibraries.vue"));
const access = provideAccessMode();
const { memberMode } = access;
const s = usePortalSession(memberMode);

const navItems = [
  { value: "home", label: "首页", icon: mdiHome },
  { value: "library", label: "影视库", icon: mdiLibraryOutline },
  { value: "requests", label: "求片", icon: mdiPlaylistPlus },
  { value: "share115", label: "115 转存", icon: mdiCloudDownloadOutline },
  { value: "virtualLibraries", label: "虚拟库", icon: mdiLibraryOutline },
  { value: "profile", label: "我的", icon: mdiAccountCircle },
] as const;

// 页面切换与跨页搜索交接已抽到 composable（P4）。
const { view, searchQuery, libraryQuery, sessionSummary, navigateTo, submitSearch, handleHomeSearch } =
  usePublicNavigation({ session: s, navItems });

const visibleNavItems = computed(() => navItems.filter((item) => s.contentAllowed.value || item.value === "profile"));
let refreshTimer: ReturnType<typeof setInterval> | undefined;
onMounted(async () => {
  void access.load();
  await s.loadMember();
  refreshTimer = setInterval(() => {
    void access.load();
    if (s.loggedInEmail.value) void s.loadMember();
  }, 60_000);
});
onBeforeUnmount(() => clearInterval(refreshTimer));
</script>

<template>
  <div class="portal">
    <template v-if="s.loggedInEmail.value">
      <header class="portal-header">
        <div class="brand">
          <img src="/logo.svg" alt="" aria-hidden="true" />
          <button type="button" class="brand-name" @click="navigateTo('home')">{{ SITE_BRAND_NAME }}</button>
          <AppVersion />
        </div>

        <nav class="portal-nav" aria-label="主导航">
          <button
            v-for="item in visibleNavItems"
            :key="item.value"
            type="button"
            :class="{ active: view === item.value }"
            @click="navigateTo(item.value)"
          >
            <SvgIcon type="mdi" :path="item.icon" :size="17" />
            {{ item.label }}
          </button>
        </nav>

        <div v-if="s.contentAllowed.value" class="portal-search">
          <SvgIcon type="mdi" :path="mdiMagnify" :size="16" aria-hidden="true" />
          <input
            v-model="searchQuery"
            type="search"
            enterkeyhint="search"
            placeholder="搜影视库 / 影片…"
            @keyup.enter="submitSearch"
          />
        </div>

        <div class="session">
          <span
            class="session-chip"
            :class="memberMode ? s.memberStatus.value : ''"
            :title="memberMode ? sessionSummary : s.loggedInEmail.value"
          >
            <b>{{ s.loggedInEmail.value }}</b>
            <small v-if="memberMode">{{ memberStatusText(s.memberStatus.value) }}</small>
          </span>
          <button type="button" class="logout" title="退出登录" @click="s.logout()">
            <SvgIcon type="mdi" :path="mdiLogout" :size="15" />
          </button>
        </div>
      </header>

      <main class="portal-main">
        <PublicHomeView
          v-if="s.contentAllowed.value && view === 'home'"
          @navigate="navigateTo"
          @search="handleHomeSearch"
        />
        <PublicLibraryView v-else-if="s.contentAllowed.value && view === 'library'" :query="libraryQuery" />
        <PublicRequestsView v-else-if="s.contentAllowed.value && view === 'requests'" />
        <Share115Workspace v-else-if="s.contentAllowed.value && view === 'share115'" :key="s.loggedInEmail.value" />
        <PublicVirtualLibraries
          v-else-if="s.contentAllowed.value && view === 'virtualLibraries'"
          :key="s.loggedInEmail.value"
        />
        <PublicProfileView v-else @navigate="navigateTo" />
      </main>

      <AnnouncementModal />

      <nav class="portal-mobile-nav" aria-label="移动端导航">
        <button
          v-for="item in visibleNavItems"
          :key="item.value"
          type="button"
          :class="{ active: view === item.value }"
          @click="navigateTo(item.value)"
        >
          <SvgIcon type="mdi" :path="item.icon" :size="20" />
          <span>{{ item.label }}</span>
        </button>
      </nav>
    </template>

    <!-- 未登录：只显示用户登录页（内含底部管理端口），保护隐私不暴露任何内容 -->
    <template v-else>
      <PublicLoginView />
    </template>
  </div>
</template>

<style scoped src="./PublicPortal.css"></style>
