<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import type { TencentSystemLibraryDetails } from "@emby-task-center/contracts/tencent-system-library";
import type { MarketLibrary, MarketLibraryDetails } from "@emby-task-center/contracts/virtual-library-market";
import { useDialogFocus } from "../../composables/useDialogFocus";
import { friendlyError } from "../../composables/portal-member";
import { virtualLibraryRequests } from "../../composables/virtual-library-requests";
import TencentCategoryFilter from "./TencentCategoryFilter.vue";
import TencentViewerSummary from "./TencentViewerSummary.vue";
import TencentWorkList from "./TencentWorkList.vue";
import VirtualLibraryAuthor from "./VirtualLibraryAuthor.vue";
import VirtualLibraryCover from "./VirtualLibraryCover.vue";
import {
  tencentCategoryLabel,
  tencentLastSuccessLabel,
  tencentSyncLabel,
  tencentSyncTone,
} from "./virtual-library-types";

/** 腾讯榜单系统库详情：查看者口径的可播放数量 + 平铺分类筛选 + 分页作品列表。 */
const props = defineProps<{ library: MarketLibrary; base: string; requireAuth: () => void }>();
const emit = defineEmits<{ close: [] }>();
const focus = useDialogFocus(() => emit("close"));
const surface = focus.surface;
const { run, error } = virtualLibraryRequests(props.requireAuth, props.base);
const loading = ref(false);
const result = ref<MarketLibraryDetails | null>(null);
const category = ref<TencentCategory | "all">("all");
const startIndex = ref(0);
const limit = 40;
/** 分类切换时旧请求可能后到：只接受最后一次请求的结果，避免把上一分类的作品渲染到新分类下。 */
let requestId = 0;
const current = computed(() => result.value?.library ?? props.library);
const details = computed<TencentSystemLibraryDetails | null>(() => result.value?.tencent ?? null);
/** 腾讯详情以 tencent.total 为准（顶层 total 描述的是 items，腾讯库的 items 恒为空）。 */
const total = computed(() => details.value?.total ?? result.value?.total ?? 0);
const pages = computed(() => Math.max(1, Math.ceil(total.value / limit)));
const page = computed(() => Math.floor(startIndex.value / limit) + 1);
const endpoint = `${props.base}/${encodeURIComponent(props.library.id)}`;
const errorMessages: Record<string, string> = {
  virtual_library_not_found: "该媒体库已下架、被移除或无权查看，请关闭详情并刷新市场。",
  emby_not_configured: "管理员尚未配置 Emby 服务，暂时无法读取此媒体库。",
  invalid_request: "请求参数无效，请刷新后重试。",
  unauthorized: "登录已失效，请重新登录。",
  emby_account_required: "请先绑定 Emby 账号，再查看此媒体库。",
};
const failure = computed(() => {
  const message = error.value;
  if (!message) return "";
  const translated = Object.entries(errorMessages).find(([code]) => friendlyError(code) === message)?.[1];
  return (
    errorMessages[message] ??
    translated ??
    (/^[a-z][a-z0-9_]*$/i.test(message) ? "腾讯榜单内容暂时无法读取，请稍后重试。" : message)
  );
});
function query(offset: number) {
  const categoryPart = category.value === "all" ? "" : `category=${category.value}&`;
  return `/${encodeURIComponent(props.library.id)}/details?${categoryPart}startIndex=${offset}&limit=${limit}`;
}
async function load(offset = startIndex.value) {
  const id = ++requestId;
  startIndex.value = offset;
  result.value = null;
  const response = await run<MarketLibraryDetails>("details", loading, query(offset));
  if (id !== requestId) return;
  if (response) result.value = response;
}
function selectCategory(value: TencentCategory | "all") {
  if (category.value === value) return;
  category.value = value;
  void load(0);
}
const previousOverflow = document.body.style.overflow;
onMounted(() => {
  focus.activate();
  document.body.style.overflow = "hidden";
  void load(0);
});
onBeforeUnmount(() => {
  document.body.style.overflow = previousOverflow;
  focus.deactivate();
});
</script>
<template>
  <Teleport to="body">
    <div ref="surface" class="vmd-backdrop" @click.self="emit('close')" @keydown="focus.onKeydown">
      <section class="vmd-dialog vul-page vm-page" role="dialog" aria-modal="true" :aria-label="`${library.name} 详情`">
        <header class="vmd-heading">
          <h2>腾讯榜单库详情</h2>
          <button type="button" aria-label="关闭媒体库详情" @click="emit('close')">关闭</button>
        </header>
        <div class="vmd-scroll">
          <header class="vmd-summary">
            <VirtualLibraryCover
              :name="current.name"
              :src="
                current.posterImageTag
                  ? `${endpoint}/poster?tag=${encodeURIComponent(current.posterImageTag)}`
                  : undefined
              "
            />
            <div>
              <h3>{{ current.name }}</h3>
              <div class="vmt-badges">
                <span class="vm-status muted">腾讯视频系统</span>
                <span v-if="details" class="vm-status" :class="tencentSyncTone(details.syncState)">{{
                  tencentSyncLabel(details.syncState)
                }}</span>
                <span v-if="details" class="vmt-board">{{ details.boardLabel }}</span>
              </div>
              <p><VirtualLibraryAuthor :library="current" /></p>
              <p v-if="details" class="vmd-hint">最近成功：{{ tencentLastSuccessLabel(details.lastSuccessAt) }}</p>
              <p class="vmd-hint">浏览榜单作品不会改变启用状态；播放结论按当前查看者实时核对。</p>
            </div>
          </header>
          <div :aria-busy="loading">
            <p v-if="loading" class="vul-state" role="status">正在读取腾讯榜单内容…</p>
            <div v-else-if="failure" class="vul-state" role="alert">
              <strong>内容读取失败</strong>
              <p>{{ failure }}</p>
              <button type="button" @click="load()">重试读取内容</button>
            </div>
            <template v-else-if="result && details">
              <TencentViewerSummary :details="details" :total="total" />
              <TencentCategoryFilter
                :categories="details.categories"
                :selected="category"
                :disabled="loading"
                @select="selectCategory"
              />
              <TencentWorkList
                v-if="details.works.length"
                :works="details.works"
                :base="base"
                :library-id="library.id"
              />
              <div v-else class="vul-state">
                <strong>当前筛选暂无作品</strong>
                <p>
                  {{
                    total
                      ? "当前页暂无作品，请返回上一页。"
                      : category === "all"
                        ? "系统还没有可展示的腾讯榜单作品，下次同步后会自动更新。"
                        : `「${tencentCategoryLabel(category)}」分类暂无可展示作品，可切换其他分类。`
                  }}
                </p>
              </div>
              <nav v-if="total > limit" class="vmd-pagination" aria-label="腾讯榜单作品分页">
                <button type="button" :disabled="startIndex === 0" @click="load(Math.max(0, startIndex - limit))">
                  上一页
                </button>
                <span>第 {{ page }} / {{ pages }} 页 · 共 {{ total }} 部作品</span>
                <button type="button" :disabled="startIndex + limit >= total" @click="load(startIndex + limit)">
                  下一页
                </button>
              </nav>
            </template>
            <div v-else class="vul-state">
              <strong>暂时没有腾讯榜单数据</strong>
              <button type="button" @click="load()">重试读取内容</button>
            </div>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>
<style src="./virtual-market-tencent.css"></style>
<style src="./virtual-user-libraries.css"></style>
<style src="./virtual-market-details.css"></style>
