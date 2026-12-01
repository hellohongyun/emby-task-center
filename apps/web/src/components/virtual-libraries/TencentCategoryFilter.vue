<script setup lang="ts">
import { computed } from "vue";
import { type TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import {
  tencentSystemCategoryOrder,
  type TencentSystemCategoryState,
} from "@emby-task-center/contracts/tencent-system-library";
import { tencentCategoryLabel } from "./virtual-library-types";

/** 平铺分类筛选（不是下拉框）：固定分类顺序，平台未提供的分类禁用并说明原因。 */
const props = defineProps<{
  categories: TencentSystemCategoryState[];
  selected: TencentCategory | "all";
  disabled?: boolean;
}>();
const emit = defineEmits<{ select: [value: TencentCategory | "all"] }>();
const ordered = computed(() =>
  tencentSystemCategoryOrder
    .map((category) => props.categories.find((entry) => entry.category === category))
    .filter((entry): entry is TencentSystemCategoryState => !!entry),
);
</script>
<template>
  <div class="vm-filters vmt-catnav" role="group" aria-label="腾讯榜单分类筛选">
    <button type="button" :aria-pressed="selected === 'all'" :disabled="disabled" @click="emit('select', 'all')">
      全部
    </button>
    <button
      v-for="entry in ordered"
      :key="entry.category"
      type="button"
      :aria-pressed="selected === entry.category"
      :disabled="disabled || !entry.supported"
      :title="entry.supported ? undefined : '平台未提供'"
      @click="emit('select', entry.category)"
    >
      {{ tencentCategoryLabel(entry.category) }} <span>{{ entry.count }}</span>
    </button>
  </div>
</template>
<style src="./virtual-market-tencent.css"></style>
