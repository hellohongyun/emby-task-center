<script setup lang="ts">
import type { TencentAnimeItem } from "@emby-task-center/contracts/tencent-anime";
import TencentMatchExplanation from "./TencentMatchExplanation.vue";
defineProps<{ item: TencentAnimeItem }>();
</script>
<template>
  <div class="tx-diagnostics">
    <p v-if="item.availability.reason" class="tx-muted">缺片判断说明：{{ item.availability.reason }}</p>
    <p v-if="item.detailError" class="tx-warning">剧集资料同步异常：{{ item.detailError }}</p>
    <TencentMatchExplanation :match="item.match" />
    <p v-if="!item.match.evidence?.length && !item.match.candidates?.length" class="tx-muted">
      当前没有需要人工处理的诊断项；自动核验结果会随后台同步更新。
    </p>
  </div>
</template>
