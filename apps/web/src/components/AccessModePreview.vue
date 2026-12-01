<script setup lang="ts">
import { computed } from "vue";
import type { AccountPreview } from "../composables/useAccessMode";

const props = defineProps<{ preview: AccountPreview; eligibleLabel: string }>();

const groups = computed(() => [
  { key: "affected", label: "切换影响", rows: props.preview.affected ?? [] },
  { key: "excluded", label: "跳过的账号", rows: props.preview.excluded },
]);
const reasons: Record<string, string> = {
  administrator: "Emby 管理员账号",
  disabled: "Emby 账号已停用",
  already_linked: "已绑定",
  conflict: "账号或邮箱冲突",
  not_email: "用户名不能用作登录邮箱",
  not_qq: "用户名无法识别为 QQ 号",
  unsupported_name: "用户名无法识别为 QQ 号或邮箱",
  member_disabled: "门户访问已停用",
  member_frozen: "原会员账号已冻结",
  membership_expired: "原会员日期已到期",
  emby_unavailable: "Emby 用户状态不可用",
  emby_limit: "当前 Emby 策略中有同时播放限制",
  external_emby_limit: "已有 Emby 限制，需在上游核对",
  unknown_emby_limit: "已有 Emby 限制，来源待核对",
  upstream_limit_unchanged: "已有 Emby 限制，需在上游核对",
  owned_stream_limit: "由本项目设置的 Emby 同时播放限制",
  policy_unavailable: "无法读取 Emby 账号策略",
  membership_rules_restore: "切回后恢复会员规则",
};
</script>

<template>
  <div class="preview-lists">
    <details :open="preview.eligible.length > 0">
      <summary>{{ eligibleLabel }}（{{ preview.eligible.length }}）</summary>
      <ul v-if="preview.eligible.length">
        <li v-for="entry in preview.eligible" :key="entry.email">{{ entry.email }}</li>
      </ul>
    </details>
    <details v-for="group in groups" v-show="group.rows.length" :key="group.key" :open="group.key === 'affected'">
      <summary>{{ group.label }}（{{ group.rows.length }}）</summary>
      <ul>
        <li v-for="(entry, index) in group.rows" :key="index">
          {{ entry.email || entry.name || "账号" }} · {{ reasons[entry.reason] ?? entry.reason }}
          <span v-if="entry.streamLimit !== undefined">（{{ entry.streamLimit }} 路）</span>
        </li>
      </ul>
    </details>
  </div>
</template>

<style scoped>
.preview-lists {
  display: grid;
  gap: 8px;
  margin: 10px 0;
}
details {
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
}
summary {
  color: var(--text);
  cursor: pointer;
  font-size: 13px;
}
ul {
  max-height: 150px;
  margin: 6px 0;
  padding-left: 20px;
  overflow: auto;
  color: var(--text-dim);
  overflow-wrap: anywhere;
  font-size: 13px;
}
</style>
