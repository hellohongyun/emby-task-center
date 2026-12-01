<script setup lang="ts">
import { computed } from "vue";
import type { TencentSystemLibraryDetails } from "@emby-task-center/contracts/tencent-system-library";

/**
 * 详情概览：把「腾讯片单作品数」和「当前查看者可播放」分开写。
 * 账号口径拿不到数字时显示待核验，绝不用服务器库存数顶替个人可播放数。
 */
const props = defineProps<{ details: TencentSystemLibraryDetails; total: number }>();
const viewer = computed(() => props.details.viewer);
const accountScope = computed(() => viewer.value.scope === "account");
const playableWork = computed(() => {
  const count = viewer.value.playableWorkCount;
  return count == null ? "当前账号可播放数量待核验" : `当前账号可播放 ${count} 部`;
});
const accountEntries = computed(() => {
  const count = viewer.value.playableEntryCount;
  return count == null ? "" : `可见播放器条目 ${count} 条`;
});
const serverEntries = computed(() => {
  const count = viewer.value.playableEntryCount ?? props.details.playerEntryCount;
  return count == null ? "实际播放器条目数待核验" : `实际播放器条目 ${count} 条`;
});
const reasonMessages: Record<string, string> = {
  emby_account_required: "请先绑定 Emby 账号，才能确认当前账号的可播放内容。",
  unauthorized: "登录已失效，请重新登录。",
  emby_not_configured: "管理员尚未配置 Emby 服务，暂时无法确认可播放内容。",
};
const viewerReason = computed(() => {
  if (viewer.value.available) return "";
  const reason = viewer.value.reason?.trim();
  if (!reason) return "暂时无法确认当前账号的可播放内容。";
  if (reasonMessages[reason]) return reasonMessages[reason];
  return /^[a-z][a-z0-9_]*$/i.test(reason) ? "暂时无法确认当前账号的可播放内容。" : reason;
});
</script>
<template>
  <section class="vmt-summary" aria-label="腾讯榜单概览">
    <p class="vmt-counts">
      <span>腾讯片单 {{ total }} 部作品</span>
      <template v-if="viewer.available && accountScope">
        <span>{{ playableWork }}</span>
        <span v-if="accountEntries">{{ accountEntries }}</span>
      </template>
      <span v-else-if="viewer.available">{{ serverEntries }}</span>
    </p>
    <p v-if="!viewer.available" class="vmt-viewer-hint" role="status">{{ viewerReason }}</p>
    <p v-else-if="!accountScope" class="vmt-viewer-hint muted" role="status">
      当前没有绑定播放器账号，这里显示服务器库存口径，不代表个人可播放数量。
    </p>
    <p v-if="details.error" class="vmt-summary-error" role="alert">
      最近一次同步失败：{{ details.error }}；已保留上次有效片单。
    </p>
  </section>
</template>
<style src="./virtual-market-tencent.css"></style>
