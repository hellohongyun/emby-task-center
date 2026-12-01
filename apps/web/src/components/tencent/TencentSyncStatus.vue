<script setup lang="ts">
import type { TencentAnimeSyncStatus } from "@emby-task-center/contracts/tencent-anime";
import { formatTime } from "./format";
defineProps<{ sync: TencentAnimeSyncStatus; syncing: boolean }>();
</script>
<template>
  <div class="tx-sync" aria-label="同步进度">
    <p v-if="syncing" class="tx-sync-text" role="status">
      <span class="tx-sync-dot" aria-hidden="true"></span>
      {{
        sync.phase === "boards"
          ? "正在同步榜单"
          : sync.phase === "details"
            ? "正在检查剧集资料"
            : "同步正在其他进程执行"
      }}<template v-if="sync.phase !== 'idle'">
        · 已处理 {{ sync.processed }} / {{ sync.total
        }}<template v-if="sync.failed"> · 失败 {{ sync.failed }}</template></template
      >
      <span v-if="sync.currentTitle" class="tx-sync-current"> · 当前作品：{{ sync.currentTitle }}</span>
    </p>
    <p v-else-if="sync.interrupted" class="tx-sync-text tx-warning">
      上次同步被中断，已完成的数据保留。后续同步将继续检查。
    </p>
    <p v-else-if="sync.finishedAt" class="tx-sync-text">
      最近一轮完成：{{ formatTime(sync.finishedAt) }} · 已处理 {{ sync.processed }} / {{ sync.total }} · 失败
      {{ sync.failed }}
    </p>
    <p v-else class="tx-sync-text tx-muted">等待首次同步</p>
    <progress
      v-if="syncing && sync.phase !== 'idle' && sync.total > 0"
      class="tx-progress"
      :value="sync.processed"
      :max="sync.total"
      aria-label="本轮同步处理进度"
    />
  </div>
</template>
