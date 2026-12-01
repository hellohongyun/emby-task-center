<script setup lang="ts">
import { computed } from "vue";
import { accountActionError, type EmbySyncStatus } from "../composables/useAccessMode";

const props = defineProps<{ sync: EmbySyncStatus }>();

const statusLabels: Record<EmbySyncStatus["status"], string> = {
  not_configured: "Emby 未配置",
  awaiting_confirmation: "等待确认首次同步",
  idle: "等待同步",
  running: "同步中",
  success: "同步成功",
  failed: "同步失败",
  confirmation_required: "自动同步暂停",
};
const instructions = computed(() => {
  if (props.sync.error)
    return accountActionError(new Error(props.sync.error), "同步暂不可用，请检查 Emby 连接后重试。");
  if (props.sync.status === "not_configured") return "在系统设置填写 Emby 地址和 API Key。";
  if (props.sync.status === "awaiting_confirmation") return "预览并确认名单后，系统会定时同步。";
  return "";
});
</script>

<template>
  <section class="sync-status" aria-labelledby="emby-sync-status-title">
    <header>
      <h3 id="emby-sync-status-title">Emby 用户同步</h3>
      <strong :class="sync.status" role="status">{{ statusLabels[sync.status] }}</strong>
    </header>
    <p v-if="instructions" class="instructions">{{ instructions }}</p>
    <p v-if="sync.automaticEnabled === false" class="instructions">自动同步已在系统设置中暂停，仍可手动同步。</p>
    <dl class="dates">
      <div>
        <dt>最近尝试</dt>
        <dd v-if="sync.lastAttemptAt">
          <time :datetime="sync.lastAttemptAt">{{ new Date(sync.lastAttemptAt).toLocaleString("zh-CN") }}</time>
        </dd>
        <dd v-else>暂无</dd>
      </div>
      <div>
        <dt>最近成功</dt>
        <dd v-if="sync.lastSuccessAt">
          <time :datetime="sync.lastSuccessAt">{{ new Date(sync.lastSuccessAt).toLocaleString("zh-CN") }}</time>
        </dd>
        <dd v-else>暂无</dd>
      </div>
    </dl>
    <dl v-if="sync.lastSuccessAt" class="counts" aria-label="最近成功同步结果">
      <div>
        <dt>新增</dt>
        <dd>{{ sync.linked }}</dd>
      </div>
      <div>
        <dt>补绑</dt>
        <dd>{{ sync.adopted }}</dd>
      </div>
      <div>
        <dt>跳过</dt>
        <dd>{{ sync.skipped }}</dd>
      </div>
      <div>
        <dt>不可用</dt>
        <dd>{{ sync.unavailable }}</dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.sync-status {
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--text);
}
header,
dl {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 18px;
}
header {
  justify-content: space-between;
}
h3 {
  margin: 0;
  font-size: 14px;
}
strong {
  font-size: 13px;
}
.success {
  color: var(--accent-strong);
}
.failed,
.confirmation_required {
  color: var(--warn);
}
.instructions,
dl {
  margin: 8px 0 0;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.5;
}
dl div {
  display: flex;
  gap: 6px;
}
dd {
  margin: 0;
  color: var(--text);
}
</style>
