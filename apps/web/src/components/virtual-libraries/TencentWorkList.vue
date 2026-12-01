<script setup lang="ts">
import { ref } from "vue";
import type { TencentSystemWork } from "@emby-task-center/contracts/tencent-system-library";
import {
  tencentCategoryLabel,
  tencentMissingEpisodeSummary,
  tencentPlaybackLabel,
  tencentPlaybackTone,
  tencentRankSummary,
} from "./virtual-library-types";

/** 腾讯片单作品列表：名次、可播放结论、缺失／待更新概览；海报 404 时保留占位，不影响整页。 */
const props = defineProps<{ works: TencentSystemWork[]; base: string; libraryId: string }>();
const failed = ref(new Set<string>());
function posterUrl(work: TencentSystemWork) {
  if (!work.posterEmbyItemId) return "";
  return `${props.base}/${encodeURIComponent(props.libraryId)}/items/${encodeURIComponent(work.posterEmbyItemId)}/poster`;
}
function rankText(work: TencentSystemWork) {
  return tencentRankSummary(work.category, work.rank, work.ranks);
}
function scopeText(work: TencentSystemWork) {
  return [work.seasonLabel, work.directoryScopeLabel].filter(Boolean).join(" · ");
}
function missingText(work: TencentSystemWork) {
  if (work.missingEpisodeLabels.length) return `已确认缺失：${tencentMissingEpisodeSummary(work.missingEpisodeLabels)}`;
  if (work.missingEpisodeCount > 0) return `已确认缺失 ${work.missingEpisodeCount} 项`;
  return "";
}
function pendingText(work: TencentSystemWork) {
  const parts: string[] = [];
  if (work.waitingEpisodeCount > 0) parts.push(`等待入库 ${work.waitingEpisodeCount} 项`);
  if (work.pendingEpisodeCount > 0) parts.push(`待核验 ${work.pendingEpisodeCount} 项`);
  return parts.join(" · ");
}
</script>
<template>
  <ul class="vmt-works" aria-label="腾讯榜单作品">
    <li v-for="work in works" :key="work.cid" class="vmt-work" :aria-label="work.title">
      <div class="vmt-work-poster">
        <img
          v-if="posterUrl(work) && !failed.has(work.cid)"
          :src="posterUrl(work)"
          :alt="`${work.title} 海报`"
          loading="lazy"
          decoding="async"
          @error="failed = new Set([...failed, work.cid])"
        />
        <div v-else class="vmt-work-placeholder" :aria-label="`${work.title}暂无海报`" role="img">
          <span aria-hidden="true">▤</span><span>暂无海报</span>
        </div>
      </div>
      <div class="vmt-work-body">
        <h3>{{ work.title }}</h3>
        <p class="vmt-work-rank">{{ rankText(work) }}</p>
        <p class="vmt-work-meta-line">
          <span v-if="work.year">{{ work.year }}</span>
          <span v-if="scopeText(work)">{{ scopeText(work) }}</span>
          <span>{{ tencentCategoryLabel(work.category) }}</span>
        </p>
        <div class="vmt-work-playback">
          <span class="vm-status" :class="tencentPlaybackTone(work.playback)">{{
            tencentPlaybackLabel(work.playback)
          }}</span>
          <span v-if="work.playbackReason" class="vmt-work-reason">{{ work.playbackReason }}</span>
        </div>
        <p v-if="missingText(work)" class="vmt-work-missing">{{ missingText(work) }}</p>
        <p v-if="pendingText(work)" class="vmt-work-pending">{{ pendingText(work) }}</p>
      </div>
    </li>
  </ul>
</template>
<style src="./virtual-market-tencent.css"></style>
