<script setup lang="ts">
import type { FollowEpisodeDetail, FollowEpisodeFile, FollowEpisodePage } from "@emby-task-center/contracts/follow";
import { computed, inject, ref, watch } from "vue";
import { virtualLibraryRequests } from "../../composables/virtual-library-requests";
import { APP_SERVICES } from "../../state/app-services";

const props = defineProps<{
  libraryId: string;
  workKey: string;
  season: number | "unassigned";
  checkedAt?: string | null;
}>();
const filters = [
  { value: "all", label: "全部" },
  { value: "missing", label: "缺集" },
  { value: "unknown_air_date", label: "日期未知" },
  { value: "unresolved", label: "目录外与待核验" },
] as const;
const emptyMessages: Record<(typeof filters)[number]["value"], string> = {
  all: "暂无分集明细。",
  missing: "没有确认缺集。",
  unknown_air_date: "没有播出日期未知且未入库的分集。",
  unresolved: "没有需要核验的文件或分集。",
};
const statusLabels = {
  owned: "已入库",
  missing: "缺集",
  scheduled: "待播",
  pending: "待核验",
  unknown_air_date: "播出日期未知",
} as const;
const reasonLabels = {
  outside_catalog: "目录外",
  number_conflict: "集号待核验",
  season_unmapped: "分季待核验",
} as const;
const matchLabels = {
  number: "集号对应",
  metadata: "分集资料核对",
  alternate_order: "替代分季顺序",
  manual: "手动指定分季",
} as const;

const services = inject(APP_SERVICES, null);
const { run, error } = virtualLibraryRequests(() => services?.requireAuth(), "/api/follow/libraries");
const filter = ref<(typeof filters)[number]["value"]>("all");
const loading = ref(false);
const rows = ref<FollowEpisodeDetail[]>([]);
const total = ref(0);
const retryOffset = ref(0);
const loaded = ref(false);
const loadedMore = computed(() => loaded.value && rows.value.length < total.value);
let requestVersion = 0;
let detailsCheckedAt: string | null | undefined;

async function load(offset = 0) {
  const version = ++requestVersion;
  retryOffset.value = offset;
  const params = new URLSearchParams({
    work: props.workKey,
    season: String(props.season),
    offset: String(offset),
    filter: filter.value,
  });
  const result = await run<FollowEpisodePage>(
    "episodes",
    loading,
    `/${encodeURIComponent(props.libraryId)}/episodes?${params}`,
  );
  if (!result || version !== requestVersion) return;
  if (offset && result.checkedAt !== detailsCheckedAt) {
    rows.value = [];
    loaded.value = false;
    await load();
    return;
  }
  detailsCheckedAt = result.checkedAt;
  rows.value = offset ? [...rows.value, ...result.rows] : result.rows;
  total.value = result.total;
  loaded.value = true;
}

watch(
  () => [props.libraryId, props.workKey, props.season, props.checkedAt, filter.value],
  () => {
    rows.value = [];
    loaded.value = false;
    void load();
  },
  { immediate: true },
);

function numberLabel(prefix: "S" | "E", value: number): string {
  return `${prefix}${String(value).padStart(2, "0")}`;
}
function filePosition(file: FollowEpisodeFile): string {
  const season = file.localSeason == null ? "" : numberLabel("S", file.localSeason);
  const episode = file.number == null ? "" : numberLabel("E", file.number);
  const end =
    file.endNumber != null && file.number != null && file.endNumber > file.number
      ? `–${numberLabel("E", file.endNumber)}`
      : "";
  return season || episode ? `Emby ${season}${episode}${end}` : "Emby 集号未知";
}
</script>

<template>
  <div class="follow-episode-panel" :aria-busy="loading">
    <div v-if="season !== 'unassigned'" class="follow-episode-filters" role="group" aria-label="分集明细筛选">
      <button
        v-for="item in filters"
        :key="item.value"
        type="button"
        :aria-pressed="filter === item.value"
        @click="filter = item.value"
      >
        {{ item.label }}
      </button>
    </div>

    <ul
      v-if="rows.length"
      class="follow-episode-rows"
      :aria-label="season === 'unassigned' ? '未归季文件' : '分集匹配结果'"
    >
      <li v-for="(row, index) in rows" :key="row.kind === 'catalog' ? `catalog:${row.number}` : `local:${index}`">
        <template v-if="row.kind === 'catalog'">
          <div class="follow-episode-meta">
            <strong
              >{{ numberLabel("E", row.number) }}<template v-if="row.title"> · {{ row.title }}</template></strong
            >
            <span class="follow-episode-state" :data-state="row.status">{{ statusLabels[row.status] }}</span>
            <time v-if="row.airDate" :datetime="row.airDate">{{ row.airDate }}</time>
          </div>
          <ul
            v-if="row.files.length"
            class="follow-episode-files"
            :aria-label="`${numberLabel('E', row.number)} 的 Emby 文件`"
          >
            <li v-for="(file, fileIndex) in row.files" :key="fileIndex">
              <span>{{ file.name || "文件名不可用" }}</span>
              <small>{{ filePosition(file) }} · {{ matchLabels[file.match] }}</small>
            </li>
          </ul>
        </template>
        <template v-else>
          <div class="follow-episode-meta">
            <strong>{{ row.file.name || "文件名不可用" }}</strong>
            <span class="follow-episode-state" data-state="pending">{{ reasonLabels[row.reason] }}</span>
          </div>
          <small>{{ filePosition(row.file) }}</small>
        </template>
      </li>
    </ul>

    <p v-if="loading" class="follow-episode-message" role="status">正在读取分集明细…</p>
    <div v-else-if="error" class="follow-episode-message follow-episode-error">
      <p role="alert">{{ error }}</p>
      <button type="button" @click="load(retryOffset)">重试读取明细</button>
    </div>
    <p v-else-if="loaded && !rows.length" class="follow-episode-message" role="status">
      {{ emptyMessages[filter] }}
    </p>
    <button v-else-if="loadedMore" type="button" class="follow-episode-more" @click="load(rows.length)">
      加载更多
    </button>
  </div>
</template>
