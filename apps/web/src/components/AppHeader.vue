<script setup lang="ts">
import { SITE_BRAND_NAME } from "@emby-task-center/contracts/site-brand";
import SvgIcon from "@jamescoyle/vue-icon";
import { mdiMonitorDashboard } from "@mdi/js";
import AppVersion from "./AppVersion.vue";
import type { AppView } from "../types";

withDefaults(defineProps<{ view?: AppView; memberMode?: boolean }>(), { memberMode: true });
const emit = defineEmits<{ system: [] }>();
const mobileTitles: Partial<Record<AppView, string>> = {
  tencentVideo: "腾讯视频",
  virtualLibraries: "虚拟媒体库",
  mediaRequests: "求片与补集",
  share115: "115 转存",
  submissions: "会员与运营",
  libraryOrder: "媒体库顺序",
  cardKeys: "卡密",
  library: "媒体库",
  system: "系统状态",
  config: "系统设置",
  logs: "日志",
};
</script>

<template>
  <header class="app-header">
    <div class="mobile-brand">
      <img class="brand-logo" src="/logo.svg" alt="" aria-hidden="true" />
      <span>{{
        view === "submissions" && !memberMode ? "用户与运营" : (view && mobileTitles[view]) || SITE_BRAND_NAME
      }}</span>
    </div>
    <div class="actions">
      <AppVersion />
      <button class="logout" type="button" title="系统状态与共享会话" @click="emit('system')">
        <SvgIcon type="mdi" :path="mdiMonitorDashboard" :size="20" /><span>系统</span>
      </button>
    </div>
  </header>
</template>

<style scoped>
.app-header {
  height: var(--header-height);
  display: flex;
  align-items: center;
  gap: 24px;
  padding: 0 32px;
  border-bottom: 1px solid #172731;
  background: #001832;
}
.mobile-brand {
  display: none;
  align-items: center;
  gap: 8px;
  font-size: 18px;
  font-weight: 760;
}
.mobile-brand .brand-logo {
  width: 26px;
  height: 26px;
  object-fit: contain;
}
.actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}
button {
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: 0;
  border-radius: 7px;
  cursor: pointer;
}
.logout {
  padding: 0 13px;
  color: #b7c1c8;
  background: rgb(255 255 255 / 6%);
}
button:focus-visible {
  outline: 3px solid rgb(105 192 106 / 55%);
  outline-offset: 2px;
}
@media (max-width: 1024px) {
  .app-header {
    min-height: 72px;
    height: auto;
    flex-wrap: wrap;
    gap: 10px;
    padding: 11px 16px 13px;
  }
  .mobile-brand {
    display: flex;
    min-width: 0;
  }
  .logout span {
    display: none;
  }
}
@media (max-width: 560px) {
  .app-header {
    min-height: 78px;
    flex-wrap: nowrap;
    padding: 14px 12px;
    border-bottom: 0;
    background: #030b11;
  }
  .mobile-brand {
    flex: 1;
    font-size: 23px;
  }
  .actions {
    margin-left: 0;
  }
  .logout {
    width: 44px;
    padding: 0;
  }
}
@media (max-width: 360px) {
  .app-header {
    gap: 6px;
  }
  .mobile-brand {
    flex: none;
    white-space: nowrap;
    font-size: 20px;
  }
  .actions {
    gap: 6px;
  }
}
</style>
