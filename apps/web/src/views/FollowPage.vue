<script setup lang="ts">
import type { FollowLibrary, FollowWork } from "@emby-task-center/contracts/follow";
import SvgIcon from "@jamescoyle/vue-icon";
import {
  mdiAlertCircleOutline,
  mdiArrowTopRight,
  mdiBookshelf,
  mdiCalendarClockOutline,
  mdiChevronRight,
  mdiMagnify,
  mdiRefresh,
} from "@mdi/js";
import { computed, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { followSeasonDisplayStatus } from "../components/virtual-libraries/follow-season-status";
import FollowRecentChanges from "../components/virtual-libraries/FollowRecentChanges.vue";
import FollowWorkCard from "../components/virtual-libraries/FollowWorkCard.vue";
import VirtualLibraryCover from "../components/virtual-libraries/VirtualLibraryCover.vue";
import { isChecking, useFollowLibraries } from "../composables/useFollowLibraries";
import { pathForView } from "../router";
import { useAppServices } from "../state/app-services";

const services = useAppServices();
const route = useRoute();
const router = useRouter();
const { libraries, loading, loaded, saving, readError, writeError, load, mutate } = useFollowLibraries(
  services.requireAuth,
);
const search = ref("");
const filters = [
  { id: "all", label: "全部" },
  { id: "missing", label: "有缺集" },
  { id: "pending", label: "待核验" },
  { id: "complete", label: "已播已齐" },
  { id: "scheduled", label: "有排期" },
] as const;
const filter = ref<(typeof filters)[number]["id"]>("all");
const library = computed(() => libraries.value.find((item) => item.id === route.query.library) ?? libraries.value[0]);
watch(() => library.value?.id, clearFilters);

function select(id: string) {
  void router.replace({ query: { ...route.query, library: id } });
}
function clearFilters() {
  search.value = "";
  filter.value = "all";
}
function libraryPoster(item: FollowLibrary) {
  return item.posterImageTag
    ? `/api/virtual-libraries/${encodeURIComponent(item.id)}/poster?tag=${encodeURIComponent(item.posterImageTag)}`
    : undefined;
}

function hasMissing(work: FollowWork) {
  return work.seasons.some((season) => season.status === "missing");
}
function isPending(work: FollowWork) {
  return (
    work.match !== "matched" ||
    !!work.warning ||
    !!work.stale ||
    work.seasons.some((season) => followSeasonDisplayStatus(season) === "pending")
  );
}

const summary = computed(() => {
  const entries = library.value?.works ?? [];
  return {
    works: entries.length,
    gaps: entries.reduce(
      (count, work) => count + work.seasons.reduce((sum, season) => sum + season.missing.length, 0),
      0,
    ),
    pending: entries.filter(isPending).length,
  };
});

function matchesFilter(work: FollowWork) {
  if (filter.value === "missing") return hasMissing(work);
  if (filter.value === "pending") return isPending(work);
  if (filter.value === "scheduled") return work.seasons.some((season) => season.nextEpisode || season.premiereDate);
  if (filter.value === "complete")
    return (
      !hasMissing(work) &&
      !isPending(work) &&
      work.seasons.some((season) => followSeasonDisplayStatus(season) === "complete")
    );
  return true;
}
function searchText(value: string) {
  return value.normalize("NFKC").toLowerCase();
}
function matchesSearch(work: FollowWork, query: string) {
  const tmdbId = work.tmdbId ?? work.detectedTmdbId;
  return [work.title, work.family?.title, tmdbId?.toString(), ...(work.aliases ?? [])].some((value) =>
    value ? searchText(value).includes(query) : false,
  );
}
const workGroups = computed(() => {
  const query = searchText(search.value.trim());
  const visible = (library.value?.works ?? [])
    .filter((work) => matchesFilter(work) && matchesSearch(work, query))
    .sort(
      (left, right) =>
        Number(hasMissing(right)) - Number(hasMissing(left)) || Number(isPending(right)) - Number(isPending(left)),
    );
  const groups = new Map<string, { key: string; title?: string; works: FollowWork[] }>();
  for (const work of visible) {
    const family = work.type === "tv" && work.match === "matched" ? work.family : undefined;
    const key = family ? `family:${family.key}` : `work:${work.key}`;
    const group = groups.get(key);
    if (group) group.works.push(work);
    else groups.set(key, { key, title: family?.title, works: [work] });
  }
  return [...groups.values()].map((group) => {
    if (group.works.length === 1) group.title = undefined;
    else group.works.sort((left, right) => (left.family?.order ?? 0) - (right.family?.order ?? 0));
    return group;
  });
});
const dates = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Shanghai" });
function libraryStatus(item: FollowLibrary) {
  if (item.state === "queued") return "等待检查";
  if (item.state === "checking") return "正在检查";
  if (item.state === "error") return "检查失败";
  const checked = item.checkedAt ? Date.parse(item.checkedAt) : Number.NaN;
  return Number.isFinite(checked) ? `最近检查 ${dates.format(checked)}` : "已检查";
}
</script>

<template>
  <div class="follow-page">
    <header class="follow-page-heading">
      <div class="follow-page-title">
        <span class="follow-heading-icon" aria-hidden="true">
          <SvgIcon type="mdi" :path="mdiCalendarClockOutline" :size="27" />
        </span>
        <h1>追更</h1>
      </div>
      <RouterLink v-if="library" :to="pathForView('virtualLibraries')" class="follow-manage">
        管理虚拟库
        <SvgIcon type="mdi" :path="mdiArrowTopRight" :size="16" aria-hidden="true" />
      </RouterLink>
    </header>
    <p v-if="readError" class="follow-error" role="alert">
      <SvgIcon type="mdi" :path="mdiAlertCircleOutline" :size="18" aria-hidden="true" />
      {{ readError }}
      <button class="follow-action" type="button" :disabled="loading || saving" @click="load()">重试</button>
    </p>
    <p v-if="!loaded && loading" class="follow-empty" role="status">正在读取追更库…</p>
    <section v-else-if="loaded && !libraries.length" class="follow-empty">
      <SvgIcon type="mdi" :path="mdiBookshelf" :size="32" aria-hidden="true" />
      <h2>还没有开启追更的虚拟库</h2>
      <p>打开「我的虚拟库」，选中一个库后开启追更。</p>
      <RouterLink :to="pathForView('virtualLibraries')" class="follow-action">前往我的虚拟库</RouterLink>
    </section>
    <div v-else-if="library" class="follow-layout">
      <nav class="follow-libraries" aria-label="追更虚拟库">
        <div class="follow-rail-title">
          <SvgIcon type="mdi" :path="mdiBookshelf" :size="19" aria-hidden="true" />
          <h2>追更虚拟库</h2>
          <span>{{ libraries.length }}<span class="sr-only"> 个虚拟库</span></span>
        </div>
        <div class="follow-library-list">
          <button
            v-for="item in libraries"
            :key="item.id"
            type="button"
            :aria-pressed="item.id === library.id"
            @click="select(item.id)"
          >
            <VirtualLibraryCover
              class="follow-library-cover"
              aria-hidden="true"
              :name="item.name"
              :src="libraryPoster(item)"
            />
            <span class="follow-library-label">
              <strong>{{ item.name }}</strong>
              <small>
                {{ item.state === "ready" || item.works.length ? `${item.works.length} 部作品` : libraryStatus(item) }}
                <template v-if="item.works.some(hasMissing)">
                  · {{ item.works.filter(hasMissing).length }} 部缺集</template
                >
              </small>
            </span>
            <SvgIcon class="follow-library-chevron" type="mdi" :path="mdiChevronRight" :size="16" aria-hidden="true" />
          </button>
        </div>
      </nav>

      <section :key="library.id" class="follow-content" aria-label="追更作品">
        <section class="follow-library-hero" :aria-label="`${library.name}概览`">
          <header class="follow-selection-heading">
            <div>
              <h2>{{ library.name }}</h2>
              <p class="follow-check-state" role="status" :data-state="library.state">{{ libraryStatus(library) }}</p>
            </div>
            <button
              class="follow-action follow-check"
              type="button"
              :disabled="saving || isChecking(library)"
              @click="mutate(library.id, 'refresh')"
            >
              <SvgIcon type="mdi" :path="mdiRefresh" :size="18" aria-hidden="true" />
              立即检查
            </button>
          </header>
          <dl v-if="library.checkedAt || summary.works || library.state === 'ready'" class="follow-library-stats">
            <div>
              <dt>追更作品</dt>
              <dd>{{ summary.works }} <small>部</small></dd>
            </div>
            <div>
              <dt>确认缺集</dt>
              <dd :data-attention="summary.gaps > 0">
                <template v-if="library.checkedAt || library.state === 'ready'">
                  {{ summary.gaps }} <small>集</small>
                </template>
                <template v-else> <span aria-hidden="true">—</span><span class="sr-only">暂无核验结果</span> </template>
              </dd>
            </div>
            <div>
              <dt>待核验作品</dt>
              <dd>
                {{ summary.pending }} <small>部</small>
                <span v-if="summary.pending" class="follow-review-note">系统会自动复查</span>
              </dd>
            </div>
          </dl>
        </section>
        <p v-if="library.error" class="follow-error" role="alert">{{ library.error }}</p>
        <p v-if="writeError" class="follow-error" role="alert">{{ writeError }}</p>
        <p v-if="library.checkedAt && (isChecking(library) || library.state === 'error')" class="follow-prior">
          当前显示上次检查结果。
        </p>
        <FollowRecentChanges v-if="library.latestChanges" :changes="library.latestChanges" />
        <div v-if="library.works.length" class="follow-tools">
          <div class="follow-filters" role="group" aria-label="追更状态筛选">
            <button
              v-for="item in filters"
              :key="item.id"
              :data-filter="item.id"
              type="button"
              :aria-pressed="item.id === filter"
              @click="filter = item.id"
            >
              {{ item.label }}
            </button>
          </div>
          <label class="follow-search">
            <SvgIcon type="mdi" :path="mdiMagnify" :size="18" aria-hidden="true" />
            <input v-model="search" type="search" aria-label="搜索作品" placeholder="搜索片名、别名或 TMDB ID" />
          </label>
        </div>
        <p v-if="!library.works.length && library.state === 'ready'" class="follow-empty">这个库还没有可追更的作品。</p>
        <p v-else-if="!library.works.length && isChecking(library)" class="follow-empty">
          检查完成后会显示作品及分季进度。
        </p>
        <div v-else-if="library.works.length && !workGroups.length" class="follow-empty">
          <p>没有符合当前筛选的作品。</p>
          <button type="button" class="follow-action" @click="clearFilters">清除筛选</button>
        </div>
        <component
          :is="group.title ? 'section' : 'div'"
          v-for="group in workGroups"
          :key="group.key"
          :class="group.title ? 'follow-family' : 'follow-family-single'"
          :aria-label="group.title ? `${group.title}系列` : undefined"
        >
          <h3 v-if="group.title" class="follow-family-heading">{{ group.title }} <small>系列</small></h3>
          <FollowWorkCard
            v-for="work in group.works"
            :key="work.key"
            :library-id="library.id"
            :checked-at="library.checkedAt"
            :work="work"
            :grouped="!!group.title"
            :disabled="saving || isChecking(library)"
            :save-mapping="(input) => mutate(library!.id, 'mapping', input)"
            :save-match="(input) => mutate(library!.id, 'match', input)"
          />
        </component>
      </section>
    </div>
  </div>
</template>

<style src="../components/virtual-libraries/follow-page.css"></style>
<style src="../components/virtual-libraries/follow-library-navigation.css"></style>
