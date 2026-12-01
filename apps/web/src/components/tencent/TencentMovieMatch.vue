<script setup lang="ts">
import { onScopeDispose, ref } from "vue";
import type {
  TencentAnimeItem,
  TencentAnimeMatchInput,
  TencentMatchCandidate,
} from "@emby-task-center/contracts/tencent-anime";
const props = defineProps<{
  item: TencentAnimeItem;
  busy: boolean;
  search: (q: string, mediaType?: "tv" | "movie") => Promise<TencentMatchCandidate[]>;
  save: (id: string, input: TencentAnimeMatchInput) => Promise<boolean>;
}>();
const emit = defineEmits<{ close: [] }>();
const query = ref(props.item.title);
const selectedId = ref<number | undefined>(
  props.item.match.targetType === "movie" ? (props.item.match.libraryItemId ?? undefined) : undefined,
);
const results = ref<TencentMatchCandidate[]>([]);
const searching = ref(false);
const error = ref("");
let revision = 0;
let disposed = false;
async function findMovies() {
  const current = ++revision;
  searching.value = true;
  error.value = "";
  try {
    const items = await props.search(query.value, "movie");
    if (!disposed && current === revision) results.value = items.filter((item) => item.mediaType !== "tv");
  } catch {
    if (!disposed && current === revision) error.value = "无法搜索 Emby 电影，请重试。";
  } finally {
    if (!disposed && current === revision) searching.value = false;
  }
}
async function saveMovie(mode: TencentAnimeMatchInput["mode"]) {
  if (mode === "manual" && !selectedId.value) {
    error.value = "请先选择 Emby 电影。";
    return;
  }
  const input: TencentAnimeMatchInput =
    mode === "manual"
      ? { mode, targetType: "movie", libraryItemId: selectedId.value, episodeOffset: 0 }
      : { mode, episodeOffset: 0 };
  if (await props.save(props.item.id, input)) emit("close");
}
onScopeDispose(() => {
  disposed = true;
  revision++;
});
void findMovies();
</script>
<template>
  <div>
    <p class="tx-muted">
      电影关联只查询 Emby 电影，不使用分季或集数偏移。选择电影不会把未验证的腾讯目录判定为完整正片。
    </p>
    <form class="tx-search" @submit.prevent="findMovies">
      <label>搜索 Emby 电影<input v-model="query" maxlength="160" /></label
      ><button :disabled="busy || searching">{{ searching ? "搜索电影中…" : "搜索电影" }}</button>
    </form>
    <p v-if="error" class="tx-warning" role="alert">{{ error }}</p>
    <p v-else-if="!searching && !results.length">没有找到电影候选，请检查 Emby 库存或修改搜索词。</p>
    <form class="tx-settings" @submit.prevent="saveMovie('manual')">
      <label
        >对应 Emby 电影<select v-model="selectedId" required :disabled="busy">
          <option :value="undefined" disabled>请选择电影</option>
          <option
            v-if="selectedId && !results.some((candidate) => candidate.libraryItemId === selectedId)"
            :value="selectedId"
          >
            {{ item.match.title || `已保存电影 #${selectedId}` }}（已保存，需核实）
          </option>
          <option v-for="candidate in results" :key="candidate.libraryItemId" :value="candidate.libraryItemId">
            {{ candidate.title }}{{ candidate.year ? ` (${candidate.year})` : "" }} · {{ candidate.rootName }}
          </option>
        </select></label
      >
      <div class="tx-card-actions">
        <button :disabled="busy || !selectedId">保存电影关联</button
        ><button type="button" :disabled="busy" @click="saveMovie('auto')">恢复自动匹配</button
        ><button type="button" :disabled="busy" @click="saveMovie('ignored')">忽略此作品</button>
      </div>
    </form>
  </div>
</template>
