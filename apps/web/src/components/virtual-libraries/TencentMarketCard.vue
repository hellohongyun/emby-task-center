<script setup lang="ts">
import { computed } from "vue";
import type { MarketLibrary } from "@emby-task-center/contracts/virtual-library-market";
import { marketSourceLabel, tencentLastSuccessLabel, tencentSyncLabel, tencentSyncTone } from "./virtual-library-types";
import VirtualLibraryAuthor from "./VirtualLibraryAuthor.vue";
import VirtualLibraryCover from "./VirtualLibraryCover.vue";

/**
 * 市场里腾讯榜单系统库的专用卡片：展示的是「在线榜作品数」与同步状态，
 * 不展示账号级可播放数量（那需要按查看者实时核对，只在详情里给出）。
 */
const props = defineProps<{
  library: MarketLibrary;
  base: string;
  pending?: boolean;
  buttonDisabled?: boolean;
  failure?: string;
}>();
const emit = defineEmits<{ toggle: []; open: [] }>();
const summary = computed(() => props.library.tencent);
const workCount = computed(() => summary.value?.workCount ?? 0);
const sourceLabel = computed(() => marketSourceLabel(props.library.source) ?? "腾讯视频系统");
const boardLabel = computed(() => summary.value?.boardLabel ?? "腾讯视频");
const syncState = computed(() => summary.value?.syncState ?? "pending");
const lastSuccess = computed(() =>
  summary.value?.lastSuccessAt ? `最近成功：${tencentLastSuccessLabel(summary.value.lastSuccessAt)}` : "尚未成功同步",
);
const description = computed(
  () => props.library.description?.trim() || "腾讯视频官方榜单自动维护的系统媒体库，仅收录可在播放器中观看的作品。",
);
const cover = computed(() =>
  props.library.posterImageTag
    ? `${props.base}/${encodeURIComponent(props.library.id)}/poster?tag=${encodeURIComponent(props.library.posterImageTag)}`
    : undefined,
);
</script>
<template>
  <article class="vm-card vmt-card" :aria-busy="pending" :aria-label="library.name">
    <button type="button" class="vm-card-preview" :aria-label="`查看 ${library.name} 详情`" @click="emit('open')">
      <VirtualLibraryCover :name="library.name" :src="cover" />
      <span class="vm-preview-label" aria-hidden="true">查看详情</span>
    </button>
    <div class="vm-card-body">
      <div class="vmt-badges">
        <span class="vm-status muted">{{ sourceLabel }}</span>
        <span class="vmt-board">{{ boardLabel }}</span>
        <span class="vm-status" :class="library.enabled ? 'good' : 'muted'">{{
          library.enabled ? "已启用" : "未启用"
        }}</span>
      </div>
      <h2>{{ library.name }}</h2>
      <div class="vmt-sync-row">
        <span class="vm-status" :class="tencentSyncTone(syncState)">{{ tencentSyncLabel(syncState) }}</span>
        <span>{{ lastSuccess }}</span>
      </div>
      <p class="vmt-count">在线榜 {{ workCount }} 部作品</p>
      <p class="vm-card-author"><VirtualLibraryAuthor :library="library" /></p>
      <p class="vm-card-hint">{{ description }}</p>
      <button type="button" :disabled="pending || buttonDisabled" @click="emit('open')">查看详情</button>
      <button
        type="button"
        :class="library.enabled ? 'vm-button-secondary' : 'vm-button-primary'"
        :disabled="pending || buttonDisabled"
        :aria-pressed="library.enabled"
        :aria-label="library.enabled ? '关闭媒体库' : '启用媒体库'"
        @click="emit('toggle')"
      >
        {{ pending ? "正在保存…" : library.enabled ? "关闭媒体库" : "启用媒体库" }}
      </button>
      <p v-if="failure" class="vm-feedback error" role="alert">{{ failure }}</p>
    </div>
  </article>
</template>
<style src="./virtual-market-tencent.css"></style>
