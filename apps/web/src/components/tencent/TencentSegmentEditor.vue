<script setup lang="ts">
import { computed, onScopeDispose, ref } from "vue";
import type { TencentMatchCandidate } from "@emby-task-center/contracts/tencent-anime";
import type { TencentSegmentDraft } from "./segment-draft";
const props = defineProps<{
  index: number;
  busy: boolean;
  initialQuery: string;
  search: (q: string) => Promise<TencentMatchCandidate[]>;
}>();
const model = defineModel<TencentSegmentDraft>({ required: true });
const emit = defineEmits<{ remove: [] }>();
const query = ref(model.value.title || props.initialQuery);
const candidates = ref<TencentMatchCandidate[]>([]);
const searching = ref(false);
const error = ref("");
let revision = 0;
let disposed = false;
const selected = computed(() => candidates.value.find((entry) => entry.libraryItemId === model.value.libraryItemId));
const end = computed({
  get: () => (model.value.sourceEnd === null ? "" : String(model.value.sourceEnd)),
  set: (value: string) => {
    model.value = { ...model.value, sourceEnd: value === "" ? null : Number(value) };
  },
});
async function findCandidates() {
  const current = ++revision;
  searching.value = true;
  error.value = "";
  try {
    const found = await props.search(query.value);
    if (!disposed && current === revision) candidates.value = found;
  } catch {
    if (!disposed && current === revision) error.value = "搜索未完成，请重试。";
  } finally {
    if (!disposed && current === revision) searching.value = false;
  }
}
function choose(event: Event) {
  const libraryItemId = Number((event.target as HTMLSelectElement).value) || undefined;
  const candidate = candidates.value.find((entry) => entry.libraryItemId === libraryItemId);
  model.value = {
    ...model.value,
    libraryItemId,
    title: candidate?.title,
    rootName: candidate?.rootName,
    available: Boolean(candidate),
    season: candidate?.seasons[0] ?? 1,
  };
}
onScopeDispose(() => {
  disposed = true;
  revision++;
});
void findCandidates();
</script>
<template>
  <fieldset class="tx-panel tx-segment" :disabled="busy">
    <legend>第 {{ index + 1 }} 段</legend>
    <p v-if="model.available === false" class="tx-warning">此段保存的 Emby 关联已失效，请重新选择对应作品及分季。</p>
    <div class="tx-search">
      <label>搜索本段 Emby 作品<input v-model="query" maxlength="160" @keydown.enter.prevent="findCandidates" /></label
      ><button type="button" :disabled="searching" @click="findCandidates">
        {{ searching ? "搜索中…" : "搜索本段" }}
      </button>
    </div>
    <p v-if="error" role="alert" class="tx-warning">{{ error }}</p>
    <div class="tx-settings">
      <label
        >本段 Emby 作品<select :value="model.libraryItemId" required @change="choose">
          <option value="" disabled>请选择作品</option>
          <option v-if="model.libraryItemId && !selected" :value="model.libraryItemId">
            {{ model.title || `已保存作品 #${model.libraryItemId}` }}（已保存，需核实）
          </option>
          <option v-for="candidate in candidates" :key="candidate.libraryItemId" :value="candidate.libraryItemId">
            {{ candidate.title }} · {{ candidate.rootName }}{{ candidate.year ? ` (${candidate.year})` : "" }}
          </option>
        </select></label
      >
      <label
        >本段分季<select v-if="selected?.seasons.length" v-model="model.season">
          <option v-for="season in selected.seasons" :key="season" :value="season">第 {{ season }} 季</option></select
        ><input v-else v-model.number="model.season" required type="number" min="1" max="999"
      /></label>
      <label>腾讯起始集<input v-model.number="model.sourceStart" required type="number" min="1" max="100000" /></label>
      <label
        >腾讯结束集<input
          v-model="end"
          type="number"
          :min="model.sourceStart"
          max="100000"
          placeholder="留空表示持续更新"
      /></label>
      <label
        >本段集数偏移<input v-model.number="model.episodeOffset" required type="number" min="-10000" max="10000"
      /></label>
    </div>
    <p class="tx-muted">
      腾讯第 {{ model.sourceStart }}{{ model.sourceEnd === null ? " 集起" : `–${model.sourceEnd} 集` }} → 本地第
      {{ model.season }} 季第 {{ model.sourceStart + model.episodeOffset
      }}{{ model.sourceEnd === null ? " 集起" : `–${model.sourceEnd + model.episodeOffset} 集` }}
    </p>
    <button type="button" @click="emit('remove')">移除此段</button>
  </fieldset>
</template>
