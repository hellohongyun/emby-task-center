<script setup lang="ts">
import { computed } from "vue";
import type { TencentAnimeItem } from "@emby-task-center/contracts/tencent-anime";
import { episodeList, numberList, periodList } from "./format";
const props = defineProps<{ item: TencentAnimeItem }>();
const variety = computed(() => props.item.category === "variety");
const movie = computed(() => props.item.category === "movie" || props.item.match.targetType === "movie");
const knownPeriods = computed(() =>
  props.item.episodes.filter((episode) => props.item.availability.localEpisodeNumbers.includes(episode.number)),
);
</script>
<template>
  <template v-if="!movie">
    <p v-if="item.availability.missingEpisodes.length" class="tx-missing">
      {{
        variety
          ? `缺少正片：${periodList(item.availability.missingEpisodes)}`
          : `缺少第 ${episodeList(item.availability.missingEpisodes)} 集`
      }}
    </p>
    <p v-if="item.availability.waitingEpisodes.length">
      {{
        variety
          ? `等待正片入库：${periodList(item.availability.waitingEpisodes)}`
          : `等待第 ${episodeList(item.availability.waitingEpisodes)} 集入库`
      }}
    </p>
    <p v-if="item.availability.pendingEpisodes?.length" class="tx-warning">
      {{
        variety
          ? `待自动核验：${periodList(item.availability.pendingEpisodes)}`
          : `待自动核验：第 ${episodeList(item.availability.pendingEpisodes)} 集`
      }}
    </p>
    <p v-if="item.availability.localEpisodeNumbers.length" class="tx-muted">
      {{
        variety
          ? knownPeriods.length
            ? `已确认入库正片：${periodList(knownPeriods)}`
            : "已确认入库的正片期数：" + item.availability.localEpisodeNumbers.length
          : `已确认入库：第 ${numberList(item.availability.localEpisodeNumbers)} 集`
      }}
    </p>
    <p v-if="!item.feature && item.episodes.length" class="tx-muted">
      {{ variety ? `腾讯已上线正片：${periodList(item.episodes)}` : `腾讯已上线：第 ${episodeList(item.episodes)} 集` }}
    </p>
  </template>
</template>
