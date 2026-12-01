<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  tencentAvailabilityStatuses,
  tencentCategoryLabels,
  type TencentAvailabilityStatus,
  type TencentCategory,
} from "@emby-task-center/contracts/tencent-anime";
import { categoryStatus } from "./format";

const props = defineProps<{
  category: TencentCategory;
  status: TencentAvailabilityStatus | "all";
  scope: "current" | "all";
  q: string;
}>();
const emit = defineEmits<{
  "update:status": [status: TencentAvailabilityStatus | "all"];
  "update:scope": [scope: "current" | "all"];
  "update:q": [q: string];
  search: [];
  clear: [];
}>();
const query = ref(props.q);
watch(
  () => props.q,
  (value) => {
    query.value = value;
  },
);
const statuses = computed(() =>
  tencentAvailabilityStatuses.filter(
    (status) => props.category !== "movie" || !["missing_episodes", "missing_season"].includes(status),
  ),
);
const dirty = computed(() => props.status !== "all" || props.scope !== "current" || query.value.trim() !== "");
function submit() {
  emit("update:q", query.value.trim());
  emit("search");
}
</script>
<template>
  <section class="tx-filters" aria-label="作品筛选">
    <div class="tx-statusfilter" role="group" aria-label="入库状态">
      <button type="button" class="tx-chip" :aria-pressed="status === 'all'" @click="emit('update:status', 'all')">
        全部
      </button>
      <button
        v-for="entry in statuses"
        :key="entry"
        type="button"
        class="tx-chip"
        :aria-pressed="status === entry"
        @click="emit('update:status', entry)"
      >
        {{ categoryStatus(entry, category) }}
      </button>
    </div>
    <div class="tx-queryrow">
      <div class="tx-scope" role="group" aria-label="收录范围">
        <button
          type="button"
          class="tx-scope-option"
          :aria-pressed="scope === 'current'"
          @click="emit('update:scope', 'current')"
        >
          当前榜单
        </button>
        <button
          type="button"
          class="tx-scope-option"
          :aria-pressed="scope === 'all'"
          title="包含已下榜的累计收录作品"
          @click="emit('update:scope', 'all')"
        >
          累计收录
        </button>
      </div>
      <form class="tx-searchform" @submit.prevent="submit">
        <input
          v-model="query"
          type="search"
          maxlength="160"
          :aria-label="`搜索${tencentCategoryLabels[category]}`"
          placeholder="输入作品名"
        />
        <button type="submit" class="tx-btn">搜索</button>
      </form>
      <button v-if="dirty" type="button" class="tx-btn tx-btn-quiet" @click="emit('clear')">清除筛选</button>
    </div>
  </section>
</template>
