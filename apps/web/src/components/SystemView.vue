<script setup lang="ts">
import SvgIcon from "@jamescoyle/vue-icon";
import { mdiCheckNetworkOutline, mdiLogout, mdiRefresh } from "@mdi/js";
import { onMounted } from "vue";
import type { SystemStatus } from "../composables/useSystem";

defineProps<{ status: SystemStatus | null; loading: boolean; error?: string }>();
const emit = defineEmits<{ refresh: []; logout: [] }>();
onMounted(() => emit("refresh"));
</script>
<template>
  <section class="system-view" aria-labelledby="system-title">
    <header>
      <div>
        <h1 id="system-title">系统状态</h1>
      </div>
      <button type="button" :disabled="loading" @click="emit('refresh')">
        <SvgIcon type="mdi" :path="mdiRefresh" :size="20" />刷新
      </button>
    </header>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="status-grid">
      <article>
        <small>媒体目录</small><strong>{{ status?.rootCount ?? "—" }}</strong
        ><span>服务器已配置的只读目录</span>
      </article>
      <article>
        <small>最近扫描</small
        ><strong class="date">{{
          status?.lastScanAt
            ? new Date(status.lastScanAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })
            : "尚未扫描"
        }}</strong>
      </article>
      <article>
        <small>服务器时区</small><strong class="date">{{ status?.serverTimezone ?? "—" }}</strong>
      </article>
    </div>
    <article class="session-card">
      <div>
        <SvgIcon type="mdi" :path="mdiCheckNetworkOutline" :size="24" />
        <div>
          <strong>管理端会话</strong
          ><span
            >管理后台使用管理员账号（首启为 admin /
            admin123，可在「系统设置」修改）；朋友访问的是公开门户，各自用邮箱登录。</span
          >
        </div>
      </div>
      <button type="button" @click="emit('logout')"><SvgIcon type="mdi" :path="mdiLogout" :size="19" />退出登录</button>
    </article>
  </section>
</template>
<style scoped>
.system-view {
  max-width: 1050px;
  margin: 0 auto;
}
.system-view > header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin: 10px 0 22px;
}
h1 {
  margin: 5px 0;
  font-size: 30px;
}
.system-view button {
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0 15px;
  border: 1px solid #315244;
  border-radius: 8px;
  color: #bce8be;
  background: #10241b;
  cursor: pointer;
}
.status-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}
.status-grid article {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 18px;
  border: 1px solid #20323c;
  border-radius: 10px;
  background: #0b161d;
}
.status-grid small,
.status-grid span {
  color: #82909a;
  font-size: 12px;
}
.status-grid strong {
  font-size: 24px;
}
.status-grid strong.date {
  font-size: 16px;
}
.session-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin: 14px 0;
  padding: 17px 18px;
  border: 1px solid #263c34;
  border-radius: 10px;
  background: #0e1c17;
}
.session-card > div {
  display: flex;
  align-items: center;
  gap: 12px;
  color: #71c775;
}
.session-card > div div {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.session-card strong {
  color: #e8edef;
}
.session-card span {
  color: #82908a;
  font-size: 12px;
}
.session-card button {
  border-color: #57343a;
  color: #ebb1b1;
  background: #251518;
}
.error {
  padding: 12px;
  color: #ef8585;
  background: #241315;
}
@media (max-width: 640px) {
  .system-view > header {
    align-items: flex-start;
  }
  .status-grid {
    grid-template-columns: 1fr;
  }
  .session-card {
    align-items: flex-start;
  }
  .session-card > button {
    flex: none;
    padding: 0 10px;
    font-size: 12px;
  }
}
</style>
