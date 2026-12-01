<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from "vue";
import type {
  TencentAnimeItem,
  TencentAnimeMatchInput,
  TencentMatchCandidate,
} from "@emby-task-center/contracts/tencent-anime";
import TencentSegmentEditor from "./TencentSegmentEditor.vue";
import TencentMovieMatch from "./TencentMovieMatch.vue";
import TencentMatchExplanation from "./TencentMatchExplanation.vue";
import { segmentError, type TencentSegmentDraft } from "./segment-draft";
const props = defineProps<{
  item: TencentAnimeItem;
  busy: boolean;
  search: (q: string, mediaType?: "tv" | "movie") => Promise<TencentMatchCandidate[]>;
  save: (id: string, input: TencentAnimeMatchInput) => Promise<boolean>;
}>();
const emit = defineEmits<{ close: [] }>();
const query = ref(props.item.match.title || props.item.title);
const results = ref<TencentMatchCandidate[]>([]);
const targetType = ref<"series" | "movie">(props.item.match.targetType ?? "series");
const movieActivated = ref(targetType.value === "movie");
watch(targetType, (value) => {
  if (value === "movie") movieActivated.value = true;
});
const selectedId = ref<number | undefined>(
  props.item.match.targetType === "movie" ? undefined : (props.item.match.libraryItemId ?? undefined),
);
const season = ref(props.item.match.season ?? 1);
const offset = ref(props.item.match.episodeOffset);
const loading = ref(false);
const error = ref("");
const savedSegments = props.item.match.segments ?? [];
const advanced = ref(savedSegments.length > 0);
let nextSegmentKey = 1;
const segments = ref<Array<TencentSegmentDraft & { key: number }>>(
  savedSegments.map((segment) => ({ ...segment, key: nextSegmentKey++ })),
);
const validation = ref("");
function openAdvanced() {
  if (!segments.value.length)
    segments.value.push({
      key: nextSegmentKey++,
      libraryItemId: selectedId.value,
      season: season.value,
      sourceStart: Math.max(1, 1 - offset.value),
      sourceEnd: null,
      episodeOffset: offset.value,
      title: props.item.match.title,
    });
  advanced.value = true;
}
function addSegment() {
  const last = segments.value[segments.value.length - 1];
  if (last?.sourceEnd === null) {
    validation.value = "请先填写上一段的腾讯结束集，再添加下一段。";
    return;
  }
  const start = (last?.sourceEnd ?? 0) + 1;
  segments.value.push({
    key: nextSegmentKey++,
    libraryItemId: last?.libraryItemId,
    title: last?.title,
    season: (last?.season ?? 0) + 1,
    sourceStart: start,
    sourceEnd: null,
    episodeOffset: 1 - start,
  });
  validation.value = "";
}
let revision = 0;
let disposed = false;
const selected = computed(() => results.value.find((candidate) => candidate.libraryItemId === selectedId.value));
async function searchCandidates() {
  const current = ++revision;
  loading.value = true;
  error.value = "";
  try {
    const items = await props.search(query.value, "tv");
    if (!disposed && current === revision) results.value = items;
  } catch {
    if (!disposed && current === revision) error.value = "无法搜索 Emby，请重试。";
  } finally {
    if (!disposed && current === revision) loading.value = false;
  }
}
watch(
  selectedId,
  () => {
    season.value = selected.value?.seasons[0] ?? 1;
  },
  { flush: "sync" },
);
function chooseRecommendation(candidate: TencentMatchCandidate) {
  if (
    candidate.mediaType === "movie" ||
    candidate.recommendedSeason == null ||
    candidate.recommendedOffset === undefined
  )
    return;
  revision++;
  loading.value = false;
  if (!results.value.some((item) => item.libraryItemId === candidate.libraryItemId)) results.value.push(candidate);
  targetType.value = "series";
  advanced.value = false;
  selectedId.value = candidate.libraryItemId;
  season.value = candidate.recommendedSeason;
  offset.value = candidate.recommendedOffset;
}
async function saveMatch(mode: TencentAnimeMatchInput["mode"]) {
  validation.value = "";
  if (mode === "manual" && advanced.value) {
    validation.value = segments.value.length ? segmentError(segments.value) : "请至少添加一段映射。";
    if (validation.value) return;
  }
  const input =
    advanced.value && mode === "manual"
      ? {
          mode,
          episodeOffset: 0,
          segments: segments.value.map(({ libraryItemId, season, sourceStart, sourceEnd, episodeOffset }) => ({
            libraryItemId: libraryItemId!,
            season,
            sourceStart,
            sourceEnd,
            episodeOffset,
          })),
        }
      : {
          mode,
          ...(mode === "manual" ? { libraryItemId: selectedId.value, season: season.value } : {}),
          episodeOffset: mode === "manual" ? offset.value : 0,
        };
  if (await props.save(props.item.id, input)) emit("close");
}
onScopeDispose(() => {
  disposed = true;
  revision++;
});
void searchCandidates();
</script>
<template>
  <section class="tx-panel tx-match" aria-labelledby="tx-match-title">
    <div class="tx-heading">
      <h2 id="tx-match-title" tabindex="-1">关联：{{ item.title }}</h2>
      <button :disabled="busy" @click="emit('close')">关闭关联</button>
    </div>
    <TencentMatchExplanation :match="item.match" :interactive="!busy" @choose="chooseRecommendation" />
    <label
      >关联目标类型<select v-model="targetType" :disabled="busy">
        <option value="series">剧集</option>
        <option value="movie">电影</option>
      </select></label
    >
    <TencentMovieMatch
      v-if="movieActivated"
      v-show="targetType === 'movie'"
      :item="item"
      :busy="busy"
      :search="search"
      :save="save"
      @close="emit('close')"
    />
    <div v-show="targetType === 'series'">
      <p class="tx-muted">选择对应作品及分季。手动关联会保存并锁定；连续集编号可通过偏移调整。</p>
      <p v-if="validation" role="alert" class="tx-warning">{{ validation }}</p>
      <template v-if="advanced">
        <p class="tx-muted">
          将连续腾讯目录按集数区间对应到不同的 Emby
          分季或作品。区间不可重叠；留空结束集仅适用于最后一段，未覆盖的正片会标记待确认。
        </p>
        <form @submit.prevent="saveMatch('manual')">
          <TencentSegmentEditor
            v-for="(segment, index) in segments"
            :key="segment.key"
            v-model="segments[index]!"
            :index="index"
            :busy="busy"
            :initial-query="item.title"
            :search="search"
            @remove="segments.splice(index, 1)"
          />
          <div class="tx-card-actions">
            <button type="button" :disabled="busy || segments.length >= 30" @click="addSegment">添加映射区间</button
            ><button :disabled="busy">保存多段关联</button
            ><button type="button" :disabled="busy" @click="saveMatch('auto')">恢复自动匹配</button
            ><button type="button" :disabled="busy" @click="saveMatch('ignored')">忽略此作品</button>
          </div>
        </form>
      </template>
      <template v-else>
        <button type="button" :disabled="busy" @click="openAdvanced">跨季或多作品区间关联</button>
        <form class="tx-search" @submit.prevent="searchCandidates">
          <label>搜索 Emby<input v-model="query" maxlength="160" placeholder="作品名称" /></label
          ><button :disabled="loading || busy">{{ loading ? "搜索中…" : "搜索 Emby" }}</button>
        </form>
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-else-if="!loading && !results.length">未找到可关联作品，请检查 Emby 库存或更换搜索词。</p>
        <form class="tx-settings" @submit.prevent="saveMatch('manual')">
          <label
            >Emby 作品<select v-model="selectedId" required :disabled="busy">
              <option :value="undefined" disabled>请选择作品</option>
              <option v-for="candidate in results" :key="candidate.libraryItemId" :value="candidate.libraryItemId">
                {{ candidate.title }}{{ candidate.year ? ` (${candidate.year})` : "" }} · {{ candidate.rootName }}
              </option>
            </select></label
          >
          <label
            >对应分季<select v-if="selected?.seasons.length" v-model="season" required :disabled="busy">
              <option v-for="number in selected.seasons" :key="number" :value="number">
                第 {{ number }} 季
              </option></select
            ><input v-else v-model.number="season" required type="number" min="1" max="999" :disabled="busy"
          /></label>
          <label
            >本地集数偏移<input
              v-model.number="offset"
              required
              type="number"
              min="-10000"
              max="10000"
              :disabled="busy"
          /></label>
          <p class="tx-muted">本地集号 = 腾讯集号 + 偏移。例如腾讯第 101 集对应本地第 1 集，填写 -100。</p>
          <div class="tx-card-actions">
            <button :disabled="busy || !selectedId">保存手动关联</button
            ><button type="button" :disabled="busy" @click="saveMatch('auto')">恢复自动匹配</button
            ><button type="button" :disabled="busy" @click="saveMatch('ignored')">忽略此作品</button>
          </div>
        </form>
      </template>
    </div>
  </section>
</template>
