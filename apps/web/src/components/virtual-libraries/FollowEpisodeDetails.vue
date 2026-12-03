<script setup lang="ts">
import SvgIcon from "@jamescoyle/vue-icon";
import { mdiChevronDown } from "@mdi/js";
import { ref } from "vue";
import FollowEpisodeDetailList from "./FollowEpisodeDetailList.vue";

defineProps<{
  libraryId: string;
  workKey: string;
  season: number | "unassigned";
  label: string;
  checkedAt?: string | null;
}>();

const expanded = ref(false);
function toggle(event: Event) {
  expanded.value = (event.currentTarget as HTMLDetailsElement).open;
}
</script>

<template>
  <details class="follow-episode-details" @toggle="toggle">
    <summary :aria-label="label">
      {{ season === "unassigned" ? "未归季文件" : "分集明细" }}
      <SvgIcon type="mdi" :path="mdiChevronDown" :size="15" aria-hidden="true" />
    </summary>
    <FollowEpisodeDetailList
      v-if="expanded"
      :library-id="libraryId"
      :work-key="workKey"
      :season="season"
      :checked-at="checkedAt"
    />
  </details>
</template>

<style src="./follow-episode-details.css"></style>
