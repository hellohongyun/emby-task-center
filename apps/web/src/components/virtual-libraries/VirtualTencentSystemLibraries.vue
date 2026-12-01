<script setup lang="ts">
import { computed, ref } from "vue";
import type { TencentSystemLibraryAdminCatalog } from "@emby-task-center/contracts/tencent-system-library";
import { virtualLibraryRequests } from "../../composables/virtual-library-requests";
import TencentSystemLibraryRow from "./TencentSystemLibraryRow.vue";
import { tencentLastSuccessLabel } from "./virtual-library-types";

/** 管理员用的腾讯榜单系统库面板：默认折叠，展开后才读取；4 个库的名称／简介／上架／海报在此维护。 */
const props = defineProps<{ requireAuth: () => void; base?: string; disabled?: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const base = props.base ?? "/api/virtual-library-market";
const { run, error } = virtualLibraryRequests(props.requireAuth, `${base}/tencent`);
const catalog = ref<TencentSystemLibraryAdminCatalog | null>(null);
const loading = ref(false);
const refreshing = ref(false);
const notice = ref("");
const libraries = computed(() => catalog.value?.libraries ?? []);
const locked = computed(() => loading.value || refreshing.value || !!props.disabled);
async function load() {
  const result = await run<TencentSystemLibraryAdminCatalog>("catalog", loading, "");
  if (result) catalog.value = result;
}
function onToggle(event: Event) {
  const details = event.currentTarget as HTMLDetailsElement | null;
  if (details?.open && !catalog.value && !loading.value) void load();
}
async function refresh() {
  if (locked.value || !catalog.value) return;
  notice.value = "";
  const result = await run<TencentSystemLibraryAdminCatalog>(
    "catalog",
    refreshing,
    "/refresh",
    { method: "POST" },
    { timeoutMs: 120_000 },
  );
  if (!result) return;
  catalog.value = result;
  notice.value = "已刷新腾讯榜单系统库，市场卡片会同步显示最新同步状态。";
  emit("changed");
}
function updated(library: TencentSystemLibraryAdminCatalog["libraries"][number]) {
  if (!catalog.value) return;
  catalog.value = {
    ...catalog.value,
    libraries: catalog.value.libraries.map((item) => (item.id === library.id ? library : item)),
  };
}
</script>
<template>
  <section class="vm-section vmt-admin" aria-label="腾讯榜单系统库管理" :aria-busy="loading || refreshing">
    <details class="vmt-admin-details" @toggle="onToggle">
      <summary>
        <span>腾讯榜单系统库</span>
        <small>腾讯视频 · 热播榜／热搜榜／飙升榜／期待榜</small>
      </summary>
      <div class="vmt-admin-body">
        <div class="vm-toolbar">
          <span class="vm-status" :class="catalog?.syncing || refreshing ? 'warn' : 'good'">{{
            refreshing ? "正在刷新同步…" : !catalog ? "尚未读取" : catalog.syncing ? "同步进行中" : "系统库已就绪"
          }}</span>
          <span class="vmt-admin-time">上次构建：{{ tencentLastSuccessLabel(catalog?.lastBuildAt) }}</span>
          <button type="button" :disabled="locked || !catalog || catalog.syncing" @click="refresh">
            {{ refreshing ? "正在刷新…" : "刷新同步" }}
          </button>
          <button v-if="!catalog" type="button" :disabled="loading" @click="load">重新读取</button>
        </div>
        <p v-if="error" class="vm-feedback error" role="alert">{{ error }}</p>
        <p v-else-if="catalog?.lastError" class="vm-feedback error" role="alert">
          最近一次更新失败：{{ catalog.lastError }}
        </p>
        <p v-if="notice" class="vm-feedback good" role="status">{{ notice }}</p>
        <p v-if="loading && !catalog" class="vm-empty" role="status">正在读取腾讯榜单系统库…</p>
        <p v-else-if="catalog && !libraries.length" class="vm-empty">
          腾讯榜单系统库尚未初始化，腾讯榜单同步完成后会自动创建这 4 个库。
        </p>
        <TencentSystemLibraryRow
          v-for="library in libraries"
          :key="library.id"
          :library="library"
          :base="base"
          :require-auth="requireAuth"
          :disabled="!!disabled || refreshing || !!catalog?.syncing"
          @updated="updated"
          @changed="emit('changed')"
        />
        <p class="vmt-admin-hint">
          这 4 个库由腾讯榜单自动维护成员；这里只修改名称、简介、海报与上架状态，不会改动 Emby 实体库。
        </p>
      </div>
    </details>
  </section>
</template>
<style src="./virtual-market-tencent-admin.css"></style>
