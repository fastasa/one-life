<script setup lang="ts">
import { useId } from "vue";

import UiIcon from "./UiIcon.vue";

defineProps<{
  title: string;
  count?: string | number;
}>();

const open = defineModel<boolean>("open", { default: false });
const contentId = `ui-disclosure-${useId()}`;
</script>

<template>
  <section class="ui-disclosure">
    <button
      type="button"
      class="ui-disclosure-trigger"
      :aria-expanded="open"
      :aria-controls="contentId"
      @click="open = !open"
    >
      <span class="ui-disclosure-title">{{ title }}</span>
      <span v-if="count !== undefined" class="ui-disclosure-count">{{ count }}</span>
      <span class="ui-disclosure-symbol" aria-hidden="true"><UiIcon :name="open ? 'minus' : 'plus'" :size="15" /></span>
    </button>
    <div v-if="open" :id="contentId" class="ui-disclosure-content">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.ui-disclosure { min-width: 0; border-top: 1px solid var(--ui-control-border); }
.ui-disclosure-trigger { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 8px; align-items: center; width: 100%; min-height: 36px; padding: 8px 2px; border-radius: 5px; color: var(--ui-text); text-align: left; background: transparent; }
.ui-disclosure-trigger:hover { background: var(--ui-olive-soft); }
.ui-disclosure-title { overflow: hidden; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.ui-disclosure-count { color: var(--ui-text-muted); font-size: 10px; font-weight: 400; }
.ui-disclosure-symbol { display: grid; width: 22px; height: 22px; place-items: center; color: var(--ui-olive-selected); font-size: 16px; font-weight: 400; }
.ui-disclosure-content { display: grid; gap: 10px; padding: 4px 0 12px; }
</style>
