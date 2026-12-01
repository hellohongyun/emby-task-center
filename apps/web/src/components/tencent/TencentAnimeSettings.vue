<script setup lang="ts">
import { reactive, watch } from "vue";
import type { TencentAnimeSettings } from "@emby-task-center/contracts/tencent-anime";
const props = defineProps<{ settings: TencentAnimeSettings; busy: boolean }>();
const emit = defineEmits<{ save: [settings: TencentAnimeSettings] }>();
const draft = reactive({ ...props.settings });
watch(
  () => JSON.stringify(props.settings),
  () => Object.assign(draft, props.settings),
);
</script>
<template>
  <section class="tx-settings-panel" aria-label="自动同步设置">
    <form class="tx-settings" @submit.prevent="emit('save', { ...draft })">
      <label class="tx-toggle tx-settings-toggle"
        ><input v-model="draft.enabled" type="checkbox" :disabled="busy" />自动获取榜单与作品资料</label
      >
      <label
        >榜单间隔（分钟）<input
          v-model.number="draft.boardIntervalMinutes"
          required
          type="number"
          min="15"
          max="1440"
          :disabled="busy"
      /></label>
      <label
        >作品资料间隔（分钟）<input
          v-model.number="draft.detailIntervalMinutes"
          required
          type="number"
          min="5"
          max="1440"
          :disabled="busy"
      /></label>
      <label
        >入库等待（分钟）<input
          v-model.number="draft.graceMinutes"
          required
          type="number"
          min="0"
          max="1440"
          :disabled="busy"
      /></label>
      <p class="tx-settings-note">
        下榜作品继续保留并跟踪；作品资料分批检查。仅已确认上线的正片参与缺失核验，包含额外付费提前观看。
      </p>
      <div class="tx-settings-actions">
        <button type="submit" class="tx-btn tx-btn-primary" :disabled="busy">保存设置</button>
        <span class="tx-muted">{{ draft.enabled ? "自动同步已开启" : "自动同步已暂停" }}</span>
      </div>
    </form>
  </section>
</template>
