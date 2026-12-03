<script setup lang="ts">
import type { FollowLocalSeason, FollowMappingInput, FollowSeasonResult } from "@emby-task-center/contracts/follow";
import { ref, watch } from "vue";

const props = defineProps<{
  mapping: FollowLocalSeason;
  seasons: FollowSeasonResult[];
  disabled: boolean;
  save: (input: FollowMappingInput) => Promise<boolean>;
}>();
const selected = ref<number | null>(null);
const applied = () => (props.mapping.manual ? props.mapping.tmdbSeason : null);
watch(applied, (value) => (selected.value = value), { immediate: true });
const currentLabel = () => {
  if (props.mapping.tmdbSeason === null) return "待确认";
  return `TMDB 第 ${props.mapping.tmdbSeason} 季 · ${props.mapping.manual ? "手动" : "自动"}`;
};
async function submit() {
  if (props.disabled || selected.value === applied()) return;
  await props.save({
    itemId: props.mapping.itemId,
    localSeason: props.mapping.localSeason,
    tmdbSeason: selected.value,
  });
}
</script>

<template>
  <li>
    <form class="follow-edit follow-map-edit" @submit.prevent="submit">
      <label>
        {{ mapping.itemName }} · Emby {{ mapping.localSeason === 0 ? "特别篇" : `第 ${mapping.localSeason} 季` }}
        <span>当前对应 {{ currentLabel() }}</span>
        <select v-model="selected" :disabled="disabled || !seasons.length">
          <option :value="null">自动识别</option>
          <option v-for="season in seasons" :key="season.seasonNumber" :value="season.seasonNumber">
            TMDB 第 {{ season.seasonNumber }} 季
          </option>
        </select>
      </label>
      <button class="follow-action" type="submit" :disabled="disabled || !seasons.length || selected === applied()">
        保存分季
      </button>
    </form>
  </li>
</template>
