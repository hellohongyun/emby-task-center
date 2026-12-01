<script setup lang="ts">
import { computed } from "vue";
import { tencentBoardLabels, type TencentAnimeItem } from "@emby-task-center/contracts/tencent-anime";
import { episodeList, formatTime, numberList, periodList } from "./format";
import TencentMatchExplanation from "./TencentMatchExplanation.vue";
const props = defineProps<{ item: TencentAnimeItem }>();
const variety = computed(() => props.item.category === "variety");
const movie = computed(() => props.item.category === "movie" || props.item.match.targetType === "movie");
const scopeLabel = computed(() => {
  const scope = props.item.directoryScope;
  return scope ? (scope.label.includes(String(scope.year)) ? scope.label : `${scope.year}年度 · ${scope.label}`) : "";
});
</script>
<template>
  <div class="tx-work-profile">
    <p v-if="scopeLabel">统计范围：{{ scopeLabel }}；此结论不代表其他年度库存。</p>
    <p v-if="item.overview" class="tx-muted">{{ item.overview }}</p>
    <details v-if="item.episodes.some((episode) => episode.parts?.length)">
      <summary>上下拆分正片（按逻辑{{ variety ? "期" : "集" }}计数）</summary>
      <template v-for="episode in item.episodes" :key="episode.id">
        <p v-if="episode.parts?.length" class="tx-muted">
          {{ variety ? periodList([episode]) : `第 ${episode.number} 集` }}：{{
            episode.parts.map((part) => `${part.label} · ${part.title}`).join("；")
          }}
        </p>
      </template>
    </details>
    <details v-if="item.excludedExtras?.length">
      <summary>已排除 {{ item.excludedExtras.length }} 个附加视频（不计入{{ variety ? "缺期" : "缺集" }}）</summary>
      <ul class="tx-extra-list">
        <li v-for="extra in item.excludedExtras" :key="extra.id">
          <strong>{{ extra.title }}</strong>
          <p class="tx-muted">{{ extra.reason }}</p>
        </li>
      </ul>
    </details>
    <details v-if="item.match.sources?.length">
      <summary>库存来源（{{ item.match.sources.length }} 处，不重复计算集数）</summary>
      <ul class="tx-extra-list">
        <li v-for="source in item.match.sources" :key="`${source.rootId}:${source.libraryItemId}`">
          {{ source.title }} · {{ source.rootName }}
        </li>
      </ul>
    </details>
    <p v-for="(segment, index) in item.match.segments" :key="`segment-${index}`">
      腾讯 {{ segment.sourceStart }}–{{ segment.sourceEnd ?? "持续更新" }} → {{ segment.title || "关联作品" }} · 第
      {{ segment.season }} 季（偏移 {{ segment.episodeOffset }}）{{ segment.available === false ? " · 关联失效" : "" }}
    </p>
    <p v-if="item.feature">
      {{ item.episodesComplete && !item.detailError ? "来源正片已确认" : "上次确认正片" }}：{{ item.feature.title
      }}{{ item.feature.access === "paid" ? "（额外付费）" : "" }}
    </p>
    <p v-else-if="item.match.targetType === 'movie'">来源正片尚待核实，手动关联不代表腾讯影片资料已完整。</p>
    <details v-if="item.featureVersions?.length">
      <summary>正片语言版本（{{ item.featureVersions.length }}）</summary>
      <p v-for="version in item.featureVersions" :key="version.id">
        {{ version.language }} · {{ version.title
        }}{{
          version.access === "paid"
            ? "（额外付费）"
            : version.access === "vip"
              ? "（会员正片）"
              : version.access === "free"
                ? "（免费正片）"
                : "（权限待核实）"
        }}
      </p>
    </details>
    <template v-if="!movie">
      <p>
        正片目录：{{
          item.episodesComplete
            ? item.directoryScope
              ? "已验证统计范围内目录"
              : "已验证完整目录"
            : "尚未完整验证，缺集结果待核实"
        }}
      </p>
      <p>
        已确认上线：{{
          item.episodes.length
            ? variety
              ? periodList(item.episodes)
              : `第 ${episodeList(item.episodes)} 集`
            : "暂无已确认正片"
        }}
      </p>
      <p v-if="!variety">
        Emby 已收录（按腾讯集号）：{{ numberList(item.availability.localEpisodeNumbers) || "暂无可核实集数" }}
      </p>
      <p v-if="item.totalEpisodes && !item.directoryScope">
        预计总{{ variety ? "期" : "集" }}数：{{ item.totalEpisodes }}（不作为已上线{{ variety ? "期" : "集" }}数）
      </p>
    </template>
    <TencentMatchExplanation :match="item.match" compact />
    <p class="tx-muted">资料同步：{{ formatTime(item.detailFetchedAt) }}</p>
    <p class="tx-muted">首次收录：{{ formatTime(item.firstSeenAt) }}</p>
    <p v-for="rank in item.ranks" :key="`rank-${rank.board}`" class="tx-muted">
      {{ tencentBoardLabels[rank.board] }}记录：{{ formatTime(rank.seenAt) }}
    </p>
  </div>
</template>
