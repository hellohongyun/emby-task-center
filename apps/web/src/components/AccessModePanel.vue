<script setup lang="ts">
import { computed, ref } from "vue";
import { RouterLink } from "vue-router";
import {
  accountActionError,
  useAccessMode,
  type ModePreview,
  type StreamLimitResult,
} from "../composables/useAccessMode";
import AccessModePreview from "./AccessModePreview.vue";

const access = useAccessMode();
const { ready, loading, error: loadError, memberMode, needsEmbyConfirmation } = access;
const preview = ref<ModePreview | null>(null);
const busy = ref(false);
const clearEmbyLimits = ref(false);
const error = ref("");
const message = ref("");
const limitResults = ref<StreamLimitResult[]>([]);
const limitOutcome = { cleared: "已清除", unchanged: "策略已变化，保留当前值", failed: "清除失败，请在 Emby 核对" };
const targetLabel = computed(() => (memberMode.value ? "用户模式" : "会员模式"));
const hasOwnedLimits = computed(() => preview.value?.affected?.some((row) => row.reason === "owned_stream_limit"));

async function loadPreview() {
  busy.value = true;
  error.value = "";
  message.value = "";
  limitResults.value = [];
  clearEmbyLimits.value = false;
  try {
    preview.value = await access.previewMode(memberMode.value ? "user" : "member");
  } catch (caught) {
    error.value = accountActionError(caught, "无法生成切换预览，请重试。");
  } finally {
    busy.value = false;
  }
}

async function confirmMode() {
  const current = preview.value;
  if (!current || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const result = await access.switchMode(current, clearEmbyLimits.value);
    message.value = result.mode === "user" ? "当前为用户模式。" : "当前为会员模式。";
    limitResults.value = result.limitResults ?? [];
    preview.value = null;
  } catch (caught) {
    preview.value = null;
    error.value = accountActionError(caught, "无法确认切换结果，请重新读取当前模式。");
    void access.load();
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="access-panel" aria-labelledby="access-mode-title">
    <header>
      <div>
        <h2 id="access-mode-title">账号与访问</h2>
        <p v-if="ready">
          当前为<strong>{{ memberMode ? "会员模式" : "用户模式" }}</strong>
        </p>
        <p v-else>{{ loading ? "正在读取…" : "访问模式尚未读取。" }}</p>
      </div>
      <button v-if="ready" type="button" :disabled="busy || loading || !!preview" @click="loadPreview">
        {{ busy && !preview ? "正在预览…" : `预览切换到${targetLabel}` }}
      </button>
    </header>
    <p v-if="ready && memberMode">通过卡密管理开通、续期、到期和会员同时播放规则。</p>
    <p v-if="ready && !memberMode">通过 Emby 同步账号，使用邮箱验证码登录门户。</p>
    <p v-if="ready && !memberMode && needsEmbyConfirmation">
      到<RouterLink to="/login/submissions">用户与运营</RouterLink>预览并确认 Emby 同步来源和名单。
    </p>

    <div v-if="preview" class="review">
      <h3>切换到{{ targetLabel }}</h3>
      <p v-if="preview.targetMode === 'user'">切换后停用卡密、会员到期和本项目的并发处置。</p>
      <p v-else>按保留的会员有效期和同时播放配置恢复会员规则。</p>
      <AccessModePreview :preview="preview" eligible-label="可继续使用门户" />
      <label v-if="preview.targetMode === 'user' && hasOwnedLimits" class="limit-option">
        <input v-model="clearEmbyLimits" type="checkbox" :disabled="busy" />
        同时尝试清除可确认由本项目设置的 Emby 并发限制
      </label>
      <div class="actions">
        <button type="button" :disabled="busy" @click="preview = null">取消</button>
        <button type="button" class="confirm" :disabled="busy" @click="confirmMode">
          {{ busy ? "切换中…" : "确认切换" }}
        </button>
      </div>
    </div>
    <p v-if="error || loadError" role="alert">
      {{ error || loadError }}
      <button v-if="loadError" type="button" :disabled="loading" @click="access.load">重新读取</button>
    </p>
    <p v-if="message" role="status">{{ message }}</p>
    <details v-if="limitResults.length" open>
      <summary>Emby 同时播放策略处理结果</summary>
      <ul>
        <li v-for="entry in limitResults" :key="entry.email">{{ entry.email }} · {{ limitOutcome[entry.result] }}</li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.access-panel {
  max-width: 1136px;
  margin: 22px auto;
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
}
header,
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
h2,
h3 {
  margin: 0;
  color: var(--text);
  font-size: 18px;
}
h3 {
  font-size: 15px;
}
p,
.limit-option,
details {
  margin: 7px 0 0;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.55;
}
strong,
a {
  color: var(--accent-strong);
}
.review {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
.limit-option {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.actions {
  justify-content: flex-end;
  margin-top: 10px;
}
button {
  min-height: 38px;
  padding: 7px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  cursor: pointer;
}
button.confirm {
  color: var(--accent-ink);
  background: var(--accent);
}
button:disabled {
  cursor: default;
  opacity: 0.58;
}
[role="alert"] {
  color: var(--danger);
}
</style>
