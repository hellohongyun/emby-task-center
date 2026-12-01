<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import {
  tencentCategoryLabels,
  type TencentAnimeItem,
  type TencentAvailabilityStatus,
  type TencentBoard,
  type TencentCategory,
} from "@emby-task-center/contracts/tencent-anime";
import { useAppServices } from "../state/app-services";
import { useTencentAnime } from "../composables/useTencentAnime";
import TencentAnimeCard from "../components/tencent/TencentAnimeCard.vue";
import TencentAnimeMatch from "../components/tencent/TencentAnimeMatch.vue";
import TencentAnimeSettings from "../components/tencent/TencentAnimeSettings.vue";
import TencentSyncStatus from "../components/tencent/TencentSyncStatus.vue";
import TencentVideoFilters from "../components/tencent/TencentVideoFilters.vue";
import TencentVideoNav from "../components/tencent/TencentVideoNav.vue";
import { formatClock, formatTime } from "../components/tencent/format";
import "../components/tencent/tencent-video.css";
import "../components/tencent/tencent-video-nav.css";
import "../components/tencent/tencent-video-results.css";
import "../components/tencent/tencent-video-match.css";
import "../components/tencent/tencent-video-work.css";
const { requireAuth } = useAppServices();
const state = useTencentAnime(requireAuth);
const { catalog, filters, loading, busy, error, notice, resultsCurrent, categoryCurrent } = state;
const selected = ref<TencentAnimeItem | null>(null);
const settingsOpen = ref(false);
const categoryLabel = computed(() => tencentCategoryLabels[filters.category]);
const boards = computed(() => (categoryCurrent.value ? (catalog.value?.boards ?? []) : []));
const inventory = computed(() => catalog.value?.inventory);
const staleBoards = computed(() =>
  (catalog.value?.boards ?? []).filter((board) => !!board.error).map((board) => board.board),
);
function setCategory(category: TencentCategory) {
  filters.category = category;
}
function setBoard(board: TencentBoard | "all") {
  filters.board = board;
}
function setStatus(status: TencentAvailabilityStatus | "all") {
  filters.status = status;
}
function setScope(scope: "current" | "all") {
  filters.scope = scope;
}
function setQuery(q: string) {
  filters.q = q;
}
function searchNow() {
  filters.page = 1;
  void state.load();
}
function clearFilters() {
  filters.status = "all";
  filters.scope = "current";
  filters.q = "";
}
watch(
  () => filters.category,
  () => {
    selected.value = null;
  },
);
let matchTrigger: HTMLElement | null = null;
function openMatch(item: TencentAnimeItem) {
  matchTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  selected.value = item;
  void nextTick(() => {
    if (selected.value?.id !== item.id) return;
    const title = document.getElementById("tx-match-title");
    title?.scrollIntoView?.({ block: "start" });
    title?.focus({ preventScroll: true });
  });
}
function closeMatch() {
  selected.value = null;
  void nextTick(() => {
    if (matchTrigger?.isConnected) matchTrigger.focus();
  });
}
onMounted(() => void state.load());
</script>
<template>
  <div class="tx-page">
    <header class="tx-pagehead">
      <div class="tx-pagehead-text">
        <h1>腾讯视频</h1>
        <p class="tx-sub">榜单发现作品后自动与 Emby 库存核对；仅已上线正片参与缺失判断，加更、纯享等附加内容单列。</p>
      </div>
      <div class="tx-actions">
        <button
          type="button"
          class="tx-btn tx-btn-primary"
          :disabled="busy || !!catalog?.syncing"
          @click="state.sync()"
        >
          {{ catalog?.syncing ? "正在同步…" : "立即同步" }}
        </button>
        <button type="button" class="tx-btn" :disabled="loading" @click="state.load()">刷新</button>
        <button
          type="button"
          class="tx-btn"
          :aria-expanded="settingsOpen"
          aria-controls="tx-settings"
          @click="settingsOpen = !settingsOpen"
        >
          同步设置
        </button>
      </div>
    </header>
    <div v-if="settingsOpen && catalog" id="tx-settings" class="tx-settings-wrap">
      <TencentAnimeSettings :settings="catalog.settings" :busy="busy" @save="state.saveSettings" />
    </div>
    <div class="tx-statusline">
      <TencentSyncStatus v-if="catalog?.sync" :sync="catalog.sync" :syncing="catalog.syncing" />
      <p v-if="inventory" class="tx-inventory">
        Emby 库存：{{ inventory.enabled ? "已启用" : "集成已关闭" }} · 最早扫描：{{
          formatTime(inventory.lastScannedAt)
        }}
        <span v-if="inventory.stale" class="tx-warning">· 部分库存过期或不可用，相关缺失结果待核实</span>
      </p>
    </div>
    <TencentVideoNav
      :category="filters.category"
      :board="filters.board"
      :boards="boards"
      @update:category="setCategory"
      @update:board="setBoard"
    />
    <p v-if="error" class="tx-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="tx-notice" role="status">{{ notice }}</p>
    <TencentVideoFilters
      :category="filters.category"
      :status="filters.status"
      :scope="filters.scope"
      :q="filters.q"
      @update:status="setStatus"
      @update:scope="setScope"
      @update:q="setQuery"
      @search="searchNow"
      @clear="clearFilters"
    />
    <TencentAnimeMatch
      v-if="selected"
      :key="selected.id"
      :item="selected"
      :busy="busy"
      :search="state.candidates"
      :save="state.setMatch"
      @close="closeMatch"
    />
    <p v-if="loading" class="tx-loading" role="status">正在读取{{ categoryLabel }}目录…</p>
    <p v-if="catalog && !resultsCurrent" class="tx-stale" role="status">当前筛选尚未成功读取，正在等待最新查询结果。</p>
    <template v-if="catalog && resultsCurrent">
      <section class="tx-results" :aria-label="`${categoryLabel}作品`">
        <div class="tx-results-head">
          <p class="tx-results-count">共 {{ catalog.total }} 部作品</p>
          <p class="tx-results-meta">
            <span>{{ catalog.settings.enabled ? "自动同步已开启" : "自动同步已暂停" }}</span>
            <span v-if="inventory?.lastScannedAt">Emby 扫描 {{ formatClock(inventory.lastScannedAt) }}</span>
          </p>
        </div>
        <p v-if="!catalog.items.length && !loading" class="tx-empty">
          {{
            catalog.total
              ? "当前页暂无作品，请返回上一页。"
              : "当前筛选下暂无作品。可调整筛选或点击「立即同步」；榜单获取失败的原因显示在上方。"
          }}
        </p>
        <div class="tx-catalog">
          <TencentAnimeCard
            v-for="item in catalog.items"
            :key="item.id"
            :item="item"
            :busy="busy"
            :stale-boards="staleBoards"
            @match="openMatch"
          />
        </div>
        <nav class="tx-pagination" :aria-label="`${categoryLabel}目录分页`">
          <button type="button" class="tx-btn" :disabled="loading || filters.page <= 1" @click="filters.page--">
            上一页
          </button>
          <span class="tx-pagecount"
            >第 {{ catalog.page }} / {{ Math.max(1, Math.ceil(catalog.total / catalog.pageSize)) }} 页</span
          >
          <button
            type="button"
            class="tx-btn"
            :disabled="loading || filters.page * catalog.pageSize >= catalog.total"
            @click="filters.page++"
          >
            下一页
          </button>
        </nav>
      </section>
    </template>
    <button v-else-if="!loading && !catalog" type="button" class="tx-btn" @click="state.load()">重新读取</button>
  </div>
</template>
