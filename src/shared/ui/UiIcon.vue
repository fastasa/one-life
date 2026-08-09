<script setup lang="ts">
import { computed } from "vue";

const props = withDefaults(defineProps<{
  name: string;
  size?: number;
}>(), {
  size: 16,
});

const iconStyle = computed(() => ({
  "--ui-icon-url": `url('/assets/icons/lucide/${props.name}.svg')`,
  "--ui-icon-size": `${props.size}px`,
}));
</script>

<template>
  <span class="ui-icon" :style="iconStyle" aria-hidden="true" />
</template>

<style scoped>
.ui-icon {
  display: inline-block;
  flex: 0 0 auto;
  width: var(--ui-icon-size);
  height: var(--ui-icon-size);
  background: currentColor;
  mask: var(--ui-icon-url) center / contain no-repeat;
}
</style>
