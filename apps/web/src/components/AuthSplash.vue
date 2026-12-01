<script setup lang="ts">
defineProps<{ error?: string }>();
const emit = defineEmits<{ retry: [] }>();
</script>

<template>
  <main class="auth-splash" role="status" aria-live="polite">
    <img class="auth-splash__mark" src="/logo.svg" alt="" aria-hidden="true" />
    <span v-if="!error" class="auth-splash__spinner" aria-hidden="true"></span>
    <p class="auth-splash__text">{{ error || "正在验证会话…" }}</p>
    <button v-if="error" type="button" @click="emit('retry')">重新连接</button>
  </main>
</template>

<style scoped>
.auth-splash {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 24px;
  color: #edf2f4;
  background: #030b11;
}
.auth-splash__mark {
  width: 84px;
  height: 84px;
  display: block;
  object-fit: contain;
}
.auth-splash__spinner {
  width: 22px;
  height: 22px;
  border: 2px solid #21313b;
  border-top-color: #68bd68;
  border-radius: 50%;
  animation: auth-splash-spin 0.9s linear infinite;
}
.auth-splash__text {
  margin: 0;
  color: #93a0aa;
  font-size: 13px;
}
button {
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius);
  color: var(--text);
  background: var(--surface-hi);
  cursor: pointer;
}
@keyframes auth-splash-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
