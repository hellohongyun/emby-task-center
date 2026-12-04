<script setup lang="ts">
import type { FollowSeasonResult, FollowSeasonReviewReason } from "@emby-task-center/contracts/follow";
import SvgIcon from "@jamescoyle/vue-icon";
import { mdiChevronDown } from "@mdi/js";
import { computed } from "vue";
import { followSeasonDisplayStatus } from "./follow-season-status";
import FollowEpisodeDetails from "./FollowEpisodeDetails.vue";

const props = defineProps<{
  season: FollowSeasonResult;
  libraryId?: string;
  workKey?: string;
  checkedAt?: string | null;
}>();
const statuses: Record<ReturnType<typeof followSeasonDisplayStatus>, string> = {
  complete: "已播已齐",
  catalog_complete: "目录已齐",
  missing: "有缺集",
  pending: "待核验",
  unknown_air_date: "播出日期未知",
  upcoming: "尚未开播",
  unscheduled: "暂无排期",
};
const reviewLabels: Record<FollowSeasonReviewReason, string> = {
  tmdb_catalog_unavailable: "暂未读到完整的 TMDB 分集目录",
  tmdb_no_schedule: "TMDB 暂无该季分集播出资料",
  tmdb_missing_air_dates: "TMDB 部分分集缺少播出日期",
  emby_inventory_incomplete: "Emby 分集库存读取不完整",
  season_mapping_ambiguous: "Emby 分季尚无法对应到 TMDB",
  episode_number_conflict: "Emby 与 TMDB 的集号无法完全对应",
  emby_numbers_outside_catalog: "Emby 有集号超出 TMDB 目录",
  related_work_unmatched: "同库疑似同一作品的条目仍待匹配",
};

const visibleRanges = 12;
const formatEpisode = (number: number) => `E${String(number).padStart(2, "0")}`;
const seasonName = computed(() => props.season.name || `第 ${props.season.seasonNumber} 季`);
const displayStatus = computed(() => followSeasonDisplayStatus(props.season));
const airedCompleteWithUnknownDates = computed(
  () => props.season.status === "pending" && displayStatus.value === "complete",
);
const showAiredCounts = computed(
  () => props.season.status !== "catalog_complete" && (props.season.aired > 0 || props.season.owned > 0),
);
const progress = computed(() => {
  const { status, aired, owned, catalogEpisodes, catalogOwned } = props.season;
  if (status === "catalog_complete") {
    if (
      catalogEpisodes != null &&
      Number.isSafeInteger(catalogEpisodes) &&
      catalogEpisodes > 0 &&
      catalogOwned != null &&
      Number.isSafeInteger(catalogOwned) &&
      catalogOwned >= 0
    )
      return { total: catalogEpisodes, owned: Math.min(catalogEpisodes, catalogOwned) };
    return null;
  }
  return aired > 0 && displayStatus.value !== "pending" ? { total: aired, owned: Math.min(aired, owned) } : null;
});
const seasonNotes = computed(() => {
  const { status, reviewReasons, outsideCatalogCount } = props.season;
  const reasons = new Set(status === "pending" || status === "catalog_complete" ? reviewReasons : undefined);
  if (outsideCatalogCount) reasons.add("emby_numbers_outside_catalog");
  return [...reasons]
    .map((reason) =>
      reason === "emby_numbers_outside_catalog" && outsideCatalogCount
        ? `Emby 另有 ${outsideCatalogCount} 个集号超出 TMDB 目录`
        : reviewLabels[reason],
    )
    .filter(Boolean);
});
const showCatalogProgress = computed(() => {
  const { status, catalogEpisodes, catalogOwned, aired, owned } = props.season;
  return (
    catalogEpisodes != null &&
    catalogEpisodes > 0 &&
    catalogOwned != null &&
    (status === "catalog_complete" || (status === "pending" && (catalogEpisodes !== aired || catalogOwned !== owned)))
  );
});
const ranges = computed(() => {
  const sorted = [...new Set(props.season.missing)].sort((left, right) => left - right);
  const consecutive: Array<{ first: number; last: number }> = [];
  for (const number of sorted) {
    const current = consecutive[consecutive.length - 1];
    if (current && number === current.last + 1) current.last = number;
    else consecutive.push({ first: number, last: number });
  }
  return consecutive.map(({ first, last }) =>
    first === last ? formatEpisode(first) : `${formatEpisode(first)}–${formatEpisode(last)}`,
  );
});
</script>

<template>
  <li class="follow-season" :data-state="displayStatus">
    <div class="follow-season-title">
      <strong>{{ seasonName }}</strong>
      <span class="follow-season-state" :data-state="displayStatus">{{ statuses[displayStatus] }}</span>
      <span v-if="season.status !== 'upcoming' && season.aired > 0 && season.nextEpisode" class="follow-season-live">
        连载中
      </span>
    </div>
    <div v-if="showAiredCounts || showCatalogProgress" class="follow-season-stock">
      <span v-if="airedCompleteWithUnknownDates">已播 {{ season.owned }}/{{ season.aired }} 集已入库</span>
      <span v-else-if="showAiredCounts">
        {{ showCatalogProgress ? "确认已播" : "已播" }} {{ season.aired }} 集 ·
        {{ showCatalogProgress ? "其中入库" : "已入库" }} {{ season.owned }} 集
      </span>
      <span v-if="showCatalogProgress"
        >目录 {{ season.catalogEpisodes }} 集 · 已核对入库 {{ season.catalogOwned }} 集</span
      >
      <progress
        v-if="progress"
        class="follow-season-progress"
        :max="progress.total"
        :value="progress.owned"
        aria-hidden="true"
      />
    </div>
    <div
      v-if="ranges.length || season.nextEpisode || season.premiereDate || seasonNotes.length || season.scheduleSource"
      class="follow-season-detail"
    >
      <span v-if="ranges.length" class="follow-missing">缺 {{ ranges.slice(0, visibleRanges).join("、") }}</span>
      <time v-if="season.nextEpisode" class="follow-next" :datetime="season.nextEpisode.airDate">
        {{ season.aired ? "下一集" : "预计开播" }} {{ formatEpisode(season.nextEpisode.number) }} ·
        {{ season.nextEpisode.airDate }}
      </time>
      <time v-else-if="season.premiereDate" class="follow-next" :datetime="season.premiereDate">
        预计开播 {{ season.premiereDate }}
      </time>
      <div v-if="seasonNotes.length" class="follow-season-notes">
        <span v-for="note in seasonNotes" :key="note">{{ note }}</span>
      </div>
      <a
        v-if="season.scheduleSource"
        class="follow-season-source"
        :href="`https://www.themoviedb.org/tv/${season.scheduleSource.tmdbId}/season/${season.scheduleSource.seasonNumber}`"
        :aria-label="`${seasonName}的补充播出资料 · TMDB`"
        target="_blank"
        rel="noopener noreferrer"
      >
        补充播出资料 · TMDB
      </a>
    </div>
    <details v-if="ranges.length > visibleRanges" class="follow-missing-extra">
      <summary>查看其余缺集 <SvgIcon type="mdi" :path="mdiChevronDown" :size="16" aria-hidden="true" /></summary>
      <p class="follow-missing">{{ ranges.slice(visibleRanges).join("、") }}</p>
    </details>
    <FollowEpisodeDetails
      v-if="season.detailCount && libraryId && workKey"
      :library-id="libraryId"
      :work-key="workKey"
      :season="season.seasonNumber"
      :label="`${seasonName}分集明细`"
      :checked-at="checkedAt"
    />
  </li>
</template>

<style src="./follow-season.css"></style>
