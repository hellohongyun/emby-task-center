<script setup lang="ts">
import type { FollowMappingInput, FollowMatchInput, FollowWork } from "@emby-task-center/contracts/follow";
import SvgIcon from "@jamescoyle/vue-icon";
import {
  mdiAlertCircleOutline,
  mdiCalendarOutline,
  mdiChevronDown,
  mdiMovieOpenOutline,
  mdiRefresh,
  mdiTuneVariant,
} from "@mdi/js";
import { computed, reactive, ref } from "vue";
import FollowEpisodeDetails from "./FollowEpisodeDetails.vue";
import FollowSeasonMapping from "./FollowSeasonMapping.vue";
import FollowSeasonRow from "./FollowSeasonRow.vue";
import { virtualLibraryItemPosterUrl } from "./virtual-library-types";

const props = defineProps<{
  libraryId: string;
  work: FollowWork;
  checkedAt?: string | null;
  grouped?: boolean;
  disabled: boolean;
  saveMapping: (input: FollowMappingInput) => Promise<boolean>;
  saveMatch: (input: FollowMatchInput) => Promise<boolean>;
}>();
const failedPosters = reactive(new Set<string>());
const posterRetry = ref(0);
const poster = computed(() =>
  props.work.itemIds
    .map((itemId) => {
      const url = virtualLibraryItemPosterUrl(props.libraryId, itemId);
      return url && posterRetry.value ? `${url}?retry=${posterRetry.value}` : url;
    })
    .find((url): url is string => url !== null && !failedPosters.has(url)),
);
function recordPosterFailure(event: Event) {
  const url = (event.currentTarget as HTMLImageElement).getAttribute("src");
  if (url) failedPosters.add(url);
}
function retryPoster() {
  posterRetry.value = Date.now();
  failedPosters.clear();
}
const matchLabel = {
  matched: "已匹配",
  pending: "待匹配",
  conflict: "ID 冲突",
};
const seriesStatus: Record<string, string> = {
  "Returning Series": "剧集连载中",
  Ended: "已完结",
  Canceled: "已取消",
  "In Production": "制作中",
  Planned: "计划中",
  Pilot: "试播",
};
const missingCount = computed(() => props.work.seasons.reduce((count, season) => count + season.missing.length, 0));
const nextSeason = computed(() =>
  props.work.seasons.reduce<{ airDate: string; aired: number } | undefined>((current, season) => {
    const airDate = season.nextEpisode?.airDate ?? season.premiereDate;
    if (!airDate) return current;
    return !current || airDate < current.airDate ? { airDate, aired: season.aired } : current;
  }, undefined),
);
const itemId = ref("");
const tmdb = ref("");
const chosenItem = computed(() =>
  props.work.itemIds.includes(itemId.value) ? itemId.value : (props.work.itemIds[0] ?? ""),
);
const badId = computed(() => {
  const raw = tmdb.value.trim();
  return raw !== "" && (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) <= 0);
});
function sourceName(id: string) {
  return props.work.mappings.find((mapping) => mapping.itemId === id)?.itemName ?? `Emby 条目 ${id}`;
}
async function setMatch(tmdbId: number | null) {
  if (!chosenItem.value || props.disabled || (tmdbId !== null && (badId.value || !tmdb.value.trim()))) return;
  if (await props.saveMatch({ itemId: chosenItem.value, tmdbId })) tmdb.value = "";
}
</script>

<template>
  <article class="follow-work">
    <header class="follow-work-summary">
      <div class="follow-work-poster">
        <img
          v-if="poster"
          :key="poster"
          :src="poster"
          :alt="`${work.title} 海报`"
          loading="lazy"
          @error="recordPosterFailure"
        />
        <button
          v-else-if="failedPosters.size"
          class="follow-poster-retry"
          type="button"
          :aria-label="`重新加载 ${work.title} 海报`"
          @click="retryPoster"
        >
          <SvgIcon type="mdi" :path="mdiRefresh" :size="21" aria-hidden="true" />
          <span>重试海报</span>
        </button>
        <SvgIcon v-else type="mdi" :path="mdiMovieOpenOutline" :size="30" aria-hidden="true" />
      </div>
      <div class="follow-work-info">
        <component :is="grouped ? 'h4' : 'h3'" class="follow-work-title">{{ work.title }}</component>
        <p class="follow-work-meta">
          <span
            >{{ work.type === "tv" ? "剧集" : "电影" }}<template v-if="work.year"> · {{ work.year }}</template></span
          >
          <span
            v-if="work.type === 'tv' && work.tmdbStatus"
            class="follow-series-status"
            :data-live="work.tmdbStatus === 'Returning Series'"
            >{{ seriesStatus[work.tmdbStatus] || work.tmdbStatus }}</span
          >
          <a
            v-if="work.tmdbId"
            :href="`https://www.themoviedb.org/${work.type}/${work.tmdbId}`"
            target="_blank"
            rel="noopener noreferrer"
            >TMDB {{ work.tmdbId }}</a
          >
          <span v-if="work.match !== 'matched'" class="follow-match-pending">
            {{ work.detectedTmdbId ? `已识别 TMDB ${work.detectedTmdbId}，待校验` : matchLabel[work.match] }}
          </span>
        </p>
        <dl v-if="missingCount || nextSeason" class="follow-work-brief">
          <div v-if="missingCount" class="follow-work-brief-missing">
            <SvgIcon type="mdi" :path="mdiAlertCircleOutline" :size="17" aria-hidden="true" />
            <dt>确认缺集</dt>
            <dd>{{ missingCount }} 集</dd>
          </div>
          <div v-if="nextSeason" class="follow-work-brief-date">
            <SvgIcon type="mdi" :path="mdiCalendarOutline" :size="17" aria-hidden="true" />
            <dt>{{ nextSeason.aired ? "下次更新" : "预计开播" }}</dt>
            <dd>
              <time :datetime="nextSeason.airDate">{{ nextSeason.airDate }}</time>
            </dd>
          </div>
        </dl>
        <details v-if="work.overview" class="follow-overview">
          <summary>作品简介 <SvgIcon type="mdi" :path="mdiChevronDown" :size="16" aria-hidden="true" /></summary>
          <p>{{ work.overview }}</p>
        </details>
        <p v-if="work.stale" class="follow-work-stale">上次核验结果 · 正在复查</p>
        <p v-if="work.warning" class="follow-warning">{{ work.warning }}</p>
      </div>
    </header>

    <section v-if="work.seasons.length || work.unassignedCount" class="follow-work-seasons">
      <component v-if="work.seasons.length" :is="grouped ? 'h5' : 'h4'" class="follow-work-seasons-title"
        >分季进度</component
      >
      <ul v-if="work.seasons.length" class="follow-seasons" aria-label="分季进度">
        <FollowSeasonRow
          v-for="season in work.seasons"
          :key="season.seasonNumber"
          :season="season"
          :library-id="libraryId"
          :work-key="work.key"
          :checked-at="checkedAt"
        />
      </ul>
      <FollowEpisodeDetails
        v-if="work.unassignedCount"
        :library-id="libraryId"
        :work-key="work.key"
        season="unassigned"
        :label="`${work.title}未归季文件`"
        :checked-at="checkedAt"
      />
    </section>

    <details v-if="work.itemIds.length" class="follow-work-settings">
      <summary>
        <SvgIcon type="mdi" :path="mdiTuneVariant" :size="17" aria-hidden="true" />
        <span>匹配与分季设置</span>
        <SvgIcon class="follow-settings-chevron" type="mdi" :path="mdiChevronDown" :size="18" aria-hidden="true" />
      </summary>
      <form class="follow-edit" @submit.prevent="setMatch(Number(tmdb))">
        <label v-if="work.itemIds.length > 1">
          Emby 条目
          <select
            :value="chosenItem"
            :disabled="disabled"
            @change="itemId = ($event.target as HTMLSelectElement).value"
          >
            <option v-for="id in work.itemIds" :key="id" :value="id">{{ sourceName(id) }}</option>
          </select>
        </label>
        <label>
          手动指定 TMDB ID
          <input
            v-model="tmdb"
            inputmode="numeric"
            placeholder="输入数字 ID"
            :aria-invalid="badId"
            :disabled="disabled"
          />
        </label>
        <button class="follow-action" type="submit" :disabled="disabled || !tmdb.trim() || badId">保存匹配</button>
        <button class="follow-action" type="button" :disabled="disabled" @click="setMatch(null)">恢复自动匹配</button>
        <p v-if="badId" class="follow-warning">请输入有效的数字 ID。</p>
      </form>
      <ul v-if="work.mappings.length" class="follow-mappings" aria-label="Emby 分季对应关系">
        <FollowSeasonMapping
          v-for="mapping in work.mappings"
          :key="`${mapping.itemId}:${mapping.localSeason}`"
          :mapping="mapping"
          :seasons="work.seasons"
          :disabled="disabled"
          :save="saveMapping"
        />
      </ul>
    </details>
  </article>
</template>

<style src="./follow-work.css"></style>
