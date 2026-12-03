<script setup lang="ts">
import type { FollowChange, FollowChangeSet } from "@emby-task-center/contracts/follow";
import { computed, ref, watch } from "vue";

const props = defineProps<{ changes: FollowChangeSet }>();
const expanded = ref(false);
watch(
  () => props.changes.checkedAt,
  () => {
    expanded.value = false;
  },
);
const visible = computed(() => (expanded.value ? props.changes.items : props.changes.items.slice(0, 3)));
const formatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "medium",
  timeStyle: "short",
});
const timestamp = computed(() => {
  const value = Date.parse(props.changes.checkedAt);
  return Number.isFinite(value) ? formatter.format(value) : "";
});
const events = {
  episodes_added: "新确认入库",
  missing_resolved: "已补齐",
  missing_detected: "新增缺集",
};
const formatEpisode = (number: number) => `E${String(number).padStart(2, "0")}`;

function text(change: FollowChange): string {
  if ("episodes" in change) {
    const listed = change.episodes.map(formatEpisode).join("、");
    return `${events[change.kind]} ${change.episodeCount} 集 · ${listed}${change.episodeCount > change.episodes.length ? "…" : ""}`;
  }
  const episode = change.episodeNumber === null ? "" : ` ${formatEpisode(change.episodeNumber)}`;
  return `${change.kind === "schedule_changed" ? "排期更新" : "公布排期"}${episode} · ${change.airDate}`;
}
</script>

<template>
  <section v-if="changes.items.length" class="follow-recent" aria-label="最近变化">
    <header>
      <h3>最近变化</h3>
      <time v-if="timestamp" :datetime="changes.checkedAt">{{ timestamp }}</time>
    </header>
    <ul>
      <li v-for="change in visible" :key="`${change.workKey}:${change.seasonNumber}:${change.kind}`">
        <strong>{{ change.title }} · {{ change.seasonName }}</strong>
        <span>{{ text(change) }}</span>
      </li>
    </ul>
    <button v-if="changes.items.length > 3" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
      {{ expanded ? "收起变化" : `查看另外 ${changes.items.length - 3} 条变化` }}
    </button>
  </section>
</template>

<style scoped>
.follow-recent {
  padding: 13px 16px;
  border: 1px solid var(--follow-line);
  border-radius: 12px;
  background: var(--follow-panel);
  min-width: 0;
}
.follow-recent header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px 14px;
  flex-wrap: wrap;
}
h3 {
  font-size: 15px;
}
time,
li span {
  color: var(--follow-muted);
  font-size: 12px;
}
ul {
  padding: 0;
  margin: 8px 0 0;
  list-style: none;
}
li {
  padding: 7px 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  align-items: baseline;
  overflow-wrap: anywhere;
}
li + li {
  border-top: 1px solid var(--follow-line);
}
li strong {
  font-size: 13px;
  font-weight: 650;
}
button {
  margin-top: 6px;
  font-size: 12px;
}
</style>
