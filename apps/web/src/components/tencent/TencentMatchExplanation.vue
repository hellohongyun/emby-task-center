<script setup lang="ts">
import { computed } from "vue";
import type { TencentAnimeMatch, TencentMatchCandidate } from "@emby-task-center/contracts/tencent-anime";
const props = defineProps<{ match: TencentAnimeMatch; interactive?: boolean; compact?: boolean }>();
const emit = defineEmits<{ choose: [candidate: TencentMatchCandidate] }>();
const confidenceLabels = { high: "高", medium: "中", low: "低" };
const candidates = computed(() => props.match.candidates ?? []);
const visibleEvidence = computed(() => (props.compact ? props.match.evidence?.slice(0, 2) : props.match.evidence));
const methods: Record<string, string> = {
  episode_titles: "连续分集标题",
  episode_titles_approx: "近似分集标题与独立资料佐证",
  explicit_missing_season: "明确季号与已验证母作品",
  cross_season_titles: "跨季标题对齐",
  cross_work_episode_identity: "跨作品分集身份与编号对齐",
  period_identity: "正片期次身份",
  period_dates: "来源与库存正片日期",
  season_premiere_date: "完整季首播日期",
  season_premiere_runtime: "完整季首播与连续分集时长",
  explicit_season: "明确季号",
  season_premiere_year: "唯一季首播年份",
  single_season_identity: "单季身份",
  needs_evidence: "现有证据（仍不足）",
  none: "现有候选（暂无可靠结果）",
  tmdb: "TMDB 身份",
  title: "片名",
  exact_title_year: "片名与年份",
  episode_overlap: "剧集编号与库存",
  manual: "手动选择",
  manual_segments: "手动区间",
  smart_segments: "分段关联",
  season_identity: "分季身份",
};
</script>
<template>
  <div
    v-if="match.evidence?.length || match.confidence || candidates.length || match.reason"
    class="tx-match-explanation"
  >
    <p v-if="match.confidence" class="tx-muted">
      匹配把握：{{ confidenceLabels[match.confidence]
      }}<template v-if="match.method && methods[match.method]"> · 依据{{ methods[match.method] }}</template>
    </p>
    <p v-if="match.reason && !compact" class="tx-muted">关联说明：{{ match.reason }}</p>
    <ul v-if="visibleEvidence?.length" aria-label="匹配依据">
      <li v-for="(entry, index) in visibleEvidence" :key="index">{{ entry }}</li>
    </ul>
    <details v-if="compact && (match.evidence?.length ?? 0) > 2">
      <summary>更多匹配依据</summary>
      <ul>
        <li v-for="(entry, index) in match.evidence?.slice(2)" :key="index">{{ entry }}</li>
      </ul>
    </details>
    <details v-if="candidates.length && !compact" :open="match.state === 'ambiguous'">
      <summary>待确认候选（{{ candidates.length }}）</summary>
      <p class="tx-muted">建议仅用于填写关联草稿，保存后才会改变关联。</p>
      <article
        v-for="candidate in candidates"
        :key="`${candidate.rootId ?? ''}:${candidate.libraryItemId}`"
        class="tx-panel"
      >
        <p>
          <strong>{{ candidate.title }}</strong
          >{{ candidate.year ? ` (${candidate.year})` : "" }} · {{ candidate.rootName }}
        </p>
        <p v-if="candidate.recommendedSeason != null">
          建议第 {{ candidate.recommendedSeason }} 季<template v-if="candidate.recommendedOffset !== undefined">
            · 本地集数偏移 {{ candidate.recommendedOffset }}</template
          >
        </p>
        <p v-else-if="candidate.seasons.length" class="tx-muted">
          库存分季：{{ candidate.seasons.join("、") }}，尚未确认对应季
        </p>
        <ul v-if="candidate.evidence?.length">
          <li v-for="(entry, index) in candidate.evidence" :key="index">{{ entry }}</li>
        </ul>
        <button
          v-if="
            interactive &&
            candidate.mediaType !== 'movie' &&
            candidate.recommendedSeason != null &&
            candidate.recommendedOffset !== undefined
          "
          type="button"
          @click="emit('choose', candidate)"
        >
          应用单季建议到草稿
        </button>
      </article>
    </details>
  </div>
</template>
<style scoped>
.tx-match-explanation {
  min-width: 0;
}
.tx-match-explanation ul {
  padding-left: 20px;
  margin: 8px 0;
  font-size: 13px;
  line-height: 1.6;
  color: #b4c5d1;
}
.tx-match-explanation li {
  overflow-wrap: anywhere;
}
</style>
