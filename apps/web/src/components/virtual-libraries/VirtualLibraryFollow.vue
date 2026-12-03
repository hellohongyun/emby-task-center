<script setup lang="ts">
import { onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import { virtualLibraryRequests } from "../../composables/virtual-library-requests";
import { pathForView } from "../../router";

const props = defineProps<{ libraryId: string; requireAuth: () => void }>();
const { run, error } = virtualLibraryRequests(props.requireAuth, "/api/follow/libraries");
const path = `/${encodeURIComponent(props.libraryId)}`;
const enabled = ref<boolean | null>(null);
const busy = ref(false);

async function load() {
  const result = await run<{ enabled: boolean }>("follow", busy, path);
  if (result) enabled.value = result.enabled;
}
onMounted(load);

async function toggle() {
  if (enabled.value === null) return load();
  const result = await run<{ enabled: boolean }>("follow", busy, path, {
    method: "PUT",
    body: JSON.stringify({ enabled: !enabled.value }),
  });
  if (result) enabled.value = result.enabled;
}
</script>

<template>
  <section class="vl-panel vm-publication" aria-label="虚拟库追更" :aria-busy="busy">
    <div class="vl-section-head">
      <div>
        <h3>追更</h3>
        <p class="vl-muted">
          {{
            enabled === null
              ? busy
                ? "正在读取追更设置…"
                : "追更设置暂不可用。"
              : enabled
                ? "已开启。可在追更页查看各季播出、入库和缺集情况。"
                : "开启后，按 TMDB 已播分集核对这个库里的作品。"
          }}
        </p>
      </div>
      <div class="vl-actions">
        <RouterLink v-if="enabled" :to="{ path: pathForView('follow'), query: { library: libraryId } }">
          查看追更
        </RouterLink>
        <button :class="enabled === false ? 'vl-primary' : undefined" type="button" :disabled="busy" @click="toggle">
          {{ busy ? "请稍候…" : enabled === null ? "重试读取设置" : enabled ? "关闭追更" : "开启追更" }}
        </button>
      </div>
    </div>
    <p v-if="error" class="vl-error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.vl-actions a {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  color: var(--accent-strong);
}
</style>
