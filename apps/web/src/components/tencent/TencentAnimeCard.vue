<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  tencentBoardLabels,
  tencentCategoryLabels,
  type TencentAnimeItem,
  type TencentBoard,
} from "@emby-task-center/contracts/tencent-anime";
import { categoryStatus, formatTime } from "./format";
import TencentEpisodeSummary from "./TencentEpisodeSummary.vue";
import TencentWorkProfileDetails from "./TencentWorkProfileDetails.vue";
import TencentWorkDiagnostics from "./TencentWorkDiagnostics.vue";
const props = withDefaults(defineProps<{ item: TencentAnimeItem; busy: boolean; staleBoards?: TencentBoard[] }>(), {
  staleBoards: () => [],
});
const emit = defineEmits<{ match: [item: TencentAnimeItem] }>();
const imageFailed = ref(false);
const diagnosticsOpen = ref(false);
const movie = computed(() => props.item.category === "movie" || props.item.match.targetType === "movie");
const scopeLabel = computed(() => {
  const scope = props.item.directoryScope;
  return scope ? (scope.label.includes(String(scope.year)) ? scope.label : `${scope.year}年度 · ${scope.label}`) : "";
});
const statusLabel = computed(() => {
  const item = props.item;
  if (item.availability.status === "missing_season" && item.match.season != null)
    return `缺少第 ${item.match.season} 季`;
  if (item.directoryScope && item.availability.status === "available") return "统计范围内正片已入库";
  return categoryStatus(item.availability.status, item.category ?? "anime");
});
const statusTone = computed(() => {
  const status = props.item.availability.status;
  if (status === "available") return "ok";
  if (status === "missing_title" || status === "missing_season" || status === "missing_episodes") return "warn";
  if (status === "waiting" || status === "upcoming") return "pending";
  return "muted";
});
const stateHint = computed(() => {
  const status = props.item.availability.status;
  if (status === "needs_review") return "后台正在自动核验，无需手动关联。";
  if (status === "unknown") return "等待上游资料，后台会自动重试；待核验不代表缺失。";
  return "";
});
function toggleDiagnostics(event: Event) {
  diagnosticsOpen.value = (event.currentTarget as HTMLDetailsElement).open;
}
watch(
  () => props.item.posterUrl,
  () => {
    imageFailed.value = false;
  },
);
</script>
<template>
  <article class="tx-card">
    <div class="tx-poster">
      <img
        v-if="item.posterUrl && !imageFailed"
        :src="item.posterUrl"
        alt=""
        loading="lazy"
        referrerpolicy="no-referrer"
        @error="imageFailed = true"
      /><span v-else>{{ tencentCategoryLabels[item.category ?? "anime"] }}</span>
    </div>
    <div class="tx-card-body">
      <div class="tx-card-head">
        <h2>{{ item.title }}</h2>
        <span v-if="item.year" class="tx-year">{{ item.year }}</span>
      </div>
      <p class="tx-status" :data-status="item.availability.status" :data-tone="statusTone">{{ statusLabel }}</p>
      <TencentEpisodeSummary :item="item" />
      <p v-if="scopeLabel" class="tx-scope">统计范围：{{ scopeLabel }}</p>
      <p v-if="item.updateText" class="tx-update">{{ item.updateText }}</p>
      <p v-if="stateHint" class="tx-hint">{{ stateHint }}</p>
      <p v-if="item.detailError" class="tx-warning tx-hint">正在等待腾讯资料恢复，已保留上次有效信息。</p>
      <p v-if="item.match.state === 'matched'" class="tx-match-line">
        <template v-if="item.match.seasonMissing">已识别 Emby 作品，第 {{ item.match.season }} 季尚未入库</template>
        <template v-else-if="movie">已关联 Emby 电影</template>
        <template v-else-if="item.category === 'variety'">已关联 Emby 正片期次</template>
        <template v-else-if="item.match.segments?.length"
          >已关联 Emby 的 {{ item.match.segments.length }} 个季集区间</template
        >
        <template v-else-if="item.match.season != null">已关联 Emby 第 {{ item.match.season }} 季</template>
        <template v-else>已关联 Emby 作品，分季待核实</template>
      </p>
      <p v-if="movie && item.match.title" class="tx-muted tx-match-line">
        Emby 电影：{{ item.match.title }} · {{ item.match.mode === "manual" ? "手动锁定" : "自动匹配" }}
      </p>
      <p v-else-if="!movie && item.match.segments?.length" class="tx-muted tx-match-line">
        Emby：{{ item.match.segments.length }} 段关联 · {{ item.match.mode === "manual" ? "手动锁定" : "自动匹配" }}
      </p>
      <p v-else-if="!movie && item.match.title" class="tx-muted tx-match-line">
        Emby：{{ item.match.title
        }}<template v-if="item.match.season != null && item.category !== 'variety'">
          · 第 {{ item.match.season }} 季</template
        >{{ item.match.mode === "manual" ? " · 手动锁定" : " · 自动匹配" }}
        <template v-if="item.category !== 'variety'"> · 集数偏移 {{ item.match.episodeOffset }}</template>
      </p>
      <div v-if="item.ranks.length" class="tx-tags" aria-label="榜单排名">
        <span
          v-for="rank in item.ranks"
          :key="rank.board"
          class="tx-tag"
          :title="`榜单记录：${formatTime(rank.seenAt)}`"
          >{{ tencentBoardLabels[rank.board] }} #{{ rank.rank }}<template v-if="!rank.current"> · 已下榜</template
          ><template v-else-if="rank.previousRank !== null && rank.previousRank !== rank.rank">
            · {{ rank.previousRank > rank.rank ? "↑" : "↓" }}{{ Math.abs(rank.previousRank - rank.rank) }}</template
          ><template v-if="staleBoards.includes(rank.board)"> · 上次榜单</template></span
        >
      </div>
      <div class="tx-card-actions">
        <a
          class="tx-action"
          :href="`https://v.qq.com/x/cover/${encodeURIComponent(item.id)}.html`"
          target="_blank"
          rel="noopener noreferrer"
          >腾讯详情 ↗</a
        >
        <details class="tx-disclosure">
          <summary class="tx-action">查看作品资料</summary>
          <div class="tx-disclosure-body"><TencentWorkProfileDetails :item="item" /></div>
        </details>
        <details class="tx-disclosure" @toggle="toggleDiagnostics">
          <summary class="tx-action">高级诊断与纠正</summary>
          <div v-if="diagnosticsOpen" class="tx-disclosure-body">
            <TencentWorkDiagnostics :item="item" />
            <button type="button" class="tx-btn" :disabled="busy" @click="emit('match', item)">管理关联</button>
          </div>
        </details>
      </div>
    </div>
  </article>
</template>
