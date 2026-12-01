<script setup lang="ts">
import { computed } from "vue";
import {
  tencentBoards,
  tencentBoardLabels,
  tencentCategories,
  tencentCategoryLabels,
  type TencentBoard,
  type TencentBoardStatus,
  type TencentCategory,
} from "@emby-task-center/contracts/tencent-anime";
import { formatClock, formatTime } from "./format";

const props = defineProps<{
  category: TencentCategory;
  board: TencentBoard | "all";
  boards: TencentBoardStatus[];
}>();
const emit = defineEmits<{
  "update:category": [category: TencentCategory];
  "update:board": [board: TencentBoard | "all"];
}>();
const status = (board: TencentBoard) => props.boards.find((entry) => entry.board === board);
function meta(board: TencentBoard) {
  const entry = status(board);
  if (!entry) return " · 读取中";
  if (entry.unsupported) return " · 平台未提供";
  if (entry.lastSuccessAt) return ` · ${entry.count} 部`;
  return entry.error ? " · 同步异常" : " · 待同步";
}
function hint(board: TencentBoard) {
  const entry = status(board);
  if (!entry) return "正在读取该分类榜单";
  if (entry.unsupported) return "此分类官方未提供该榜单，不是网络错误，也不会用其他榜单补齐";
  const time = entry.lastSuccessAt ? `最近成功：${formatTime(entry.lastSuccessAt)}` : "尚未成功同步";
  return entry.error ? `${entry.error}；${time}` : time;
}
const failed = computed(() => props.boards.filter((entry) => !entry.unsupported && !!entry.error));
const latest = computed(() => {
  const times = props.boards
    .filter((entry) => !entry.unsupported && entry.lastSuccessAt)
    .map((entry) => Date.parse(entry.lastSuccessAt!))
    .filter(Number.isFinite);
  return times.length ? formatClock(new Date(Math.max(...times)).toISOString()) : "";
});
</script>
<template>
  <section class="tx-nav">
    <nav class="tx-catnav" aria-label="腾讯视频分类">
      <button
        v-for="entry in tencentCategories"
        :key="entry"
        type="button"
        class="tx-cat"
        :aria-pressed="category === entry"
        @click="emit('update:category', entry)"
      >
        {{ tencentCategoryLabels[entry] }}
      </button>
    </nav>
    <div class="tx-boardbar">
      <nav class="tx-boardnav" :aria-label="`${tencentCategoryLabels[category]}榜单`">
        <button type="button" class="tx-board" :aria-pressed="board === 'all'" @click="emit('update:board', 'all')">
          全部榜单
        </button>
        <button
          v-for="entry in tencentBoards"
          :key="entry"
          type="button"
          class="tx-board"
          :aria-label="tencentBoardLabels[entry]"
          :aria-pressed="board === entry"
          :aria-describedby="`tx-board-hint-${entry}`"
          :disabled="status(entry)?.unsupported === true"
          :title="hint(entry)"
          @click="emit('update:board', entry)"
        >
          {{ tencentBoardLabels[entry] }}{{ meta(entry) }}
        </button>
      </nav>
      <p v-if="latest" class="tx-board-update">榜单更新 {{ latest }}</p>
    </div>
    <p v-for="entry in tencentBoards" :id="`tx-board-hint-${entry}`" :key="`hint-${entry}`" class="sr-only">
      {{ tencentBoardLabels[entry] }}：{{ hint(entry) }}
    </p>
    <p v-for="entry in failed" :key="`error-${entry.board}`" class="tx-board-error" role="status">
      {{ tencentBoardLabels[entry.board] }}同步失败：{{ entry.error }}。已保留上次有效榜单。
    </p>
  </section>
</template>
