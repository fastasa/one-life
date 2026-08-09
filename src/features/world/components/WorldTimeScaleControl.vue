<script setup lang="ts">
import { computed, nextTick, ref } from "vue";

import type { TimeScale } from "../../../../shared/contracts/simulation";
import UiIcon from "../../../shared/ui/UiIcon.vue";

const props = defineProps<{
  modelValue: TimeScale;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  change: [value: TimeScale];
}>();

const scales: { value: TimeScale; label: string }[] = [
  { value: 0, label: "暂停 · 0 倍速" },
  { value: 0.5, label: "0.5 倍速" },
  { value: 1, label: "1 倍速" },
  { value: 1.5, label: "1.5 倍速" },
  { value: 2, label: "2 倍速" },
];

const root = ref<HTMLElement | null>(null);
const expanded = ref(false);
const currentIndex = computed(() => Math.max(0, scales.findIndex((scale) => scale.value === props.modelValue)));
const currentLabel = computed(() => `${props.modelValue}×`);
const currentIcon = computed(() => props.modelValue === 0 ? "pause" : "play");

const selectScale = (value: TimeScale) => {
  if (!props.disabled && value !== props.modelValue) emit("change", value);
};

const handleTrackKeydown = (event: KeyboardEvent) => {
  let nextIndex = currentIndex.value;
  if (event.key === "ArrowLeft" || event.key === "ArrowDown") nextIndex -= 1;
  else if (event.key === "ArrowRight" || event.key === "ArrowUp") nextIndex += 1;
  else if (event.key === "Home") nextIndex = 0;
  else if (event.key === "End") nextIndex = scales.length - 1;
  else return;
  event.preventDefault();
  selectScale(scales[Math.max(0, Math.min(scales.length - 1, nextIndex))]!.value);
};

const handleFocusOut = async (event: FocusEvent) => {
  await nextTick();
  const nextTarget = event.relatedTarget;
  if (!(nextTarget instanceof Node) || !root.value?.contains(nextTarget)) expanded.value = false;
};
</script>

<template>
  <section
    ref="root"
    class="world-time-scale"
    :class="{ expanded }"
    aria-label="世界时间流速"
    @mouseenter="expanded = true"
    @mouseleave="expanded = false"
    @focusin="expanded = true"
    @focusout="handleFocusOut"
  >
    <div id="world-time-scale-options" class="scale-content" :aria-hidden="!expanded">
      <output class="scale-label" aria-live="polite">{{ currentLabel }}</output>
      <div class="scale-track" role="radiogroup" aria-label="选择世界时间流速" @keydown="handleTrackKeydown">
        <span class="track-line" aria-hidden="true" />
        <button
          v-for="scale in scales"
          :key="scale.value"
          type="button"
          class="scale-point ui-state-button"
          role="radio"
          :aria-checked="scale.value === modelValue"
          :aria-label="scale.label"
          :title="scale.label"
          :tabindex="scale.value === modelValue ? 0 : -1"
          :disabled="disabled"
          @click="selectScale(scale.value)"
        >
          <span class="point-marker" aria-hidden="true" />
        </button>
      </div>
    </div>
    <button
      type="button"
      class="scale-trigger"
      :aria-expanded="expanded"
      aria-controls="world-time-scale-options"
      :aria-label="`世界时间 ${currentLabel}；展开选择`"
      :title="`世界时间 ${currentLabel}`"
      @click="expanded = !expanded"
    >
      <UiIcon :name="currentIcon" :size="15" />
    </button>
  </section>
</template>

<style scoped>
.world-time-scale {
  position: fixed;
  z-index: 7;
  top: 10px;
  right: 10px;
  width: 36px;
  height: 36px;
  overflow: hidden;
  border: 1px solid var(--ui-control-border);
  border-radius: 999px;
  color: var(--ui-text);
  background: rgb(247 245 237 / 96%);
  box-shadow: 0 5px 16px rgb(36 43 35 / 9%);
  transition: width .18s ease, box-shadow .18s ease;
}
.world-time-scale.expanded,
.world-time-scale:hover,
.world-time-scale:focus-within {
  width: 228px;
  box-shadow: 0 7px 20px rgb(36 43 35 / 13%);
}
.scale-content {
  display: grid;
  grid-template-columns: 40px 1fr;
  align-items: center;
  width: 190px;
  height: 34px;
  opacity: 0;
  transition: opacity .1s ease;
  pointer-events: none;
}
.expanded .scale-content,
.world-time-scale:hover .scale-content,
.world-time-scale:focus-within .scale-content {
  opacity: 1;
  transition-delay: .05s;
  pointer-events: auto;
}
.scale-label {
  color: var(--ui-olive-selected);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}
.scale-track {
  position: relative;
  display: grid;
  grid-template-columns: repeat(5, 28px);
  align-items: center;
  width: 140px;
  height: 34px;
}
.track-line {
  position: absolute;
  right: 14px;
  left: 14px;
  height: 2px;
  border-radius: 999px;
  background: var(--ui-range-track);
}
.scale-point {
  position: relative;
  display: grid;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 999px;
  color: var(--ui-olive-selected);
  background: transparent;
  place-items: center;
}
.scale-point:hover:not(:disabled) { background: var(--ui-olive-soft); }
.scale-point[aria-checked="true"] { color: #f8f7f1; background: var(--ui-olive-selected); }
.scale-point[aria-checked="true"]:hover:not(:disabled) { background: var(--ui-olive-selected); }
.point-marker {
  width: 6px;
  height: 6px;
  border: 1px solid currentColor;
  border-radius: 50%;
  background: currentColor;
}
.scale-point[aria-checked="true"] .point-marker { width: 8px; height: 8px; }
.scale-trigger {
  position: absolute;
  top: 1px;
  right: 1px;
  display: grid;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 50%;
  color: #f8f7f1;
  background: var(--ui-olive-selected);
  place-items: center;
}
.scale-trigger:hover:not(:disabled) { color: #fff; background: var(--ui-olive-selected); }
@media (max-width: 360px) {
  .world-time-scale.expanded,
  .world-time-scale:hover,
  .world-time-scale:focus-within { width: 220px; }
  .scale-content { width: 182px; }
  .scale-track { grid-template-columns: repeat(5, 26px); width: 130px; }
  .scale-point { width: 26px; height: 28px; }
}
</style>
