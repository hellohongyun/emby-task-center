<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { TencentSystemLibraryAdminView } from "@emby-task-center/contracts/tencent-system-library";
import { virtualLibraryRequests } from "../../composables/virtual-library-requests";
import VirtualLibraryCover from "./VirtualLibraryCover.vue";
import { tencentLastSuccessLabel, tencentSyncLabel, tencentSyncTone } from "./virtual-library-types";

/**
 * 单个腾讯榜单系统库的管理行：名称／简介／上架状态是草稿，统一保存；海报单独上传。
 * 保存失败时不丢弃草稿，方便用户修正后重试。
 */
const props = defineProps<{
  library: TencentSystemLibraryAdminView;
  base: string;
  requireAuth: () => void;
  disabled?: boolean;
}>();
const emit = defineEmits<{ updated: [library: TencentSystemLibraryAdminView]; changed: [] }>();
const { run, error } = virtualLibraryRequests(props.requireAuth, `${props.base}/tencent`);
const name = ref("");
const description = ref("");
const published = ref(false);
const saved = ref({ name: "", description: "", published: false });
const busy = ref(false);
const uploading = ref(false);
const notice = ref("");
const locked = computed(() => busy.value || uploading.value || !!props.disabled);
const posterUrl = computed(() =>
  props.library.posterImageTag
    ? `${props.base}/${encodeURIComponent(props.library.id)}/poster?tag=${encodeURIComponent(props.library.posterImageTag)}`
    : undefined,
);
function reset(library: TencentSystemLibraryAdminView) {
  name.value = library.name;
  description.value = library.description ?? "";
  published.value = library.published;
  saved.value = { name: library.name, description: library.description ?? "", published: library.published };
}
function patch() {
  const value: { name?: string; description?: string | null; published?: boolean } = {};
  if (name.value.trim() !== saved.value.name) value.name = name.value.trim();
  if (description.value.trim() !== (saved.value.description ?? ""))
    value.description = description.value.trim() || null;
  if (published.value !== saved.value.published) value.published = published.value;
  return value;
}
const dirty = computed(() => Object.keys(patch()).length > 0);
const saveDisabled = computed(() => locked.value || !dirty.value || !name.value.trim());
function apply(library: TencentSystemLibraryAdminView) {
  reset(library);
  emit("updated", library);
  emit("changed");
}
async function save() {
  if (saveDisabled.value) return;
  notice.value = "";
  const result = await run<{ library: TencentSystemLibraryAdminView }>(
    "row",
    busy,
    `/${encodeURIComponent(props.library.id)}`,
    { method: "PUT", body: JSON.stringify(patch()) },
  );
  if (!result) return;
  apply(result.library);
  notice.value = "已保存，市场卡片会同步更新。";
}
function invalidFile(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return "请选择 JPEG、PNG 或 WebP 图片";
  if (file.size === 0 || file.size > 5 * 1024 * 1024) return "图片大小需大于 0 且不超过 5 MB";
  return "";
}
async function uploadPoster(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || locked.value) return;
  const invalid = invalidFile(file);
  if (invalid) {
    error.value = invalid;
    return;
  }
  notice.value = "";
  const result = await run<{ library: TencentSystemLibraryAdminView }>(
    "poster",
    uploading,
    `/${encodeURIComponent(props.library.id)}/poster`,
    { method: "PUT", body: file, headers: { "Content-Type": file.type } },
    { timeoutMs: 120_000 },
  );
  if (!result) return;
  apply(result.library);
  notice.value = "海报已更新，市场卡片会同步显示。";
}
async function removePoster() {
  if (locked.value) return;
  notice.value = "";
  const result = await run<{ library: TencentSystemLibraryAdminView }>(
    "poster",
    uploading,
    `/${encodeURIComponent(props.library.id)}/poster`,
    { method: "DELETE" },
  );
  if (!result) return;
  apply(result.library);
  notice.value = "已移除自定义海报，恢复系统默认海报。";
}
watch(
  () => props.library,
  (next) => {
    if (!dirty.value && !locked.value) reset(next);
  },
);
reset(props.library);
</script>
<template>
  <article class="vmt-admin-row" :aria-label="library.name" :aria-busy="busy || uploading">
    <div class="vmt-admin-poster">
      <VirtualLibraryCover :name="library.name" :src="posterUrl" />
      <label class="vmt-admin-upload">
        <span>{{ uploading ? "正在上传…" : "上传海报" }}</span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label="上传海报"
          :disabled="locked"
          @change="uploadPoster"
        />
      </label>
      <button v-if="library.posterImageTag" type="button" :disabled="locked" @click="removePoster">移除海报</button>
    </div>
    <div class="vmt-admin-fields">
      <label class="vm-field">媒体库名称<input v-model="name" type="text" maxlength="60" :disabled="locked" /></label>
      <label class="vm-field"
        >简介<textarea v-model="description" rows="2" maxlength="500" :disabled="locked"></textarea>
      </label>
      <div class="vmt-admin-actions">
        <button
          type="button"
          :aria-pressed="published"
          :aria-label="`${published ? '下架' : '上架'} ${library.name}`"
          :disabled="locked"
          @click="published = !published"
        >
          {{ published ? "下架" : "上架" }}
        </button>
        <span class="vm-status" :class="dirty ? 'warn' : 'good'">{{ dirty ? "有未保存的更改" : "已保存" }}</span>
        <button class="vm-button-primary" type="button" :disabled="saveDisabled" @click="save">
          {{ busy ? "正在保存…" : "保存" }}
        </button>
      </div>
      <p class="vmt-admin-sync">
        <span class="vm-status" :class="tencentSyncTone(library.summary.syncState)">{{
          tencentSyncLabel(library.summary.syncState)
        }}</span>
        <span>在线榜 {{ library.summary.workCount }} 部作品</span>
        <span>最近成功：{{ tencentLastSuccessLabel(library.summary.lastSuccessAt) }}</span>
      </p>
      <p v-if="library.summary.error" class="vm-feedback error" role="alert">{{ library.summary.error }}</p>
      <p v-if="error" class="vm-feedback error" role="alert">{{ error }}</p>
      <p v-else-if="notice" class="vm-feedback good" role="status">{{ notice }}</p>
    </div>
  </article>
</template>
<style src="./virtual-market-tencent-admin.css"></style>
