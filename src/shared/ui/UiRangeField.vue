<script setup lang="ts">
import { computed, ref } from "vue";

import UiIcon from "./UiIcon.vue";

const props = withDefaults(defineProps<{
  modelValue: number;
  min?: number;
  max?: number;
  step?: number;
  label: string;
}>(), {
  min: 0,
  max: 100,
  step: 1,
});

const emit = defineEmits<{ "update:modelValue": [value: number] }>();
const dragging = ref(false);
const centerLocked = ref(false);
const precision = computed(() => Math.max(
  String(props.step).split(".")[1]?.length ?? 0,
  String(props.min).split(".")[1]?.length ?? 0,
));
const round = (value: number) => Number(value.toFixed(precision.value));
const clampToStep = (value: number) => round(Math.min(
  props.max,
  Math.max(props.min, props.min + Math.round((value - props.min) / props.step) * props.step),
));
const center = computed(() => clampToStep((props.min + props.max) / 2));
const magneticThreshold = computed(() => Math.max(props.step * 2, (props.max - props.min) * .04));
const progress = computed(() => `${((props.modelValue - props.min) / (props.max - props.min)) * 100}%`);
const update = (value: number) => emit("update:modelValue", clampToStep(value));
const changeBy = (direction: -1 | 1) => update(props.modelValue + props.step * direction);
const onPointerDown = () => {
  dragging.value = true;
  centerLocked.value = false;
};
const onPointerEnd = () => {
  dragging.value = false;
  centerLocked.value = false;
};
const onInput = (event: Event) => {
  const raw = Number((event.target as HTMLInputElement).value);
  if (!dragging.value) {
    update(raw);
    return;
  }
  const distance = Math.abs(raw - center.value);
  if (centerLocked.value) {
    if (distance <= magneticThreshold.value + props.step) {
      update(center.value);
      return;
    }
    centerLocked.value = false;
  }
  if (distance <= magneticThreshold.value) {
    centerLocked.value = true;
    update(center.value);
    return;
  }
  update(raw);
};
</script>

<template>
  <div class="ui-range-field">
    <button
      type="button"
      class="ui-range-step"
      :aria-label="`${label}减少 ${step}`"
      :disabled="modelValue <= min"
      @click="changeBy(-1)"
    ><UiIcon name="minus" :size="14" /></button>
    <span class="ui-range-track-shell">
      <span class="ui-range-center" aria-hidden="true" />
      <input
        type="range"
        :aria-label="label"
        :min="min"
        :max="max"
        :step="step"
        :value="modelValue"
        :style="{ '--ui-range-progress': progress }"
        @pointerdown="onPointerDown"
        @pointerup="onPointerEnd"
        @pointercancel="onPointerEnd"
        @input="onInput"
      >
    </span>
    <button
      type="button"
      class="ui-range-step"
      :aria-label="`${label}增加 ${step}`"
      :disabled="modelValue >= max"
      @click="changeBy(1)"
    ><UiIcon name="plus" :size="14" /></button>
  </div>
</template>

<style scoped>
.ui-range-field { display: grid; grid-template-columns: 28px minmax(90px, 1fr) 28px; gap: 7px; align-items: center; }
.ui-range-step { display: grid; width: 28px; height: 28px; padding: 0; place-items: center; border-radius: 6px; color: var(--ui-text); background: var(--ui-control-muted); font-size: 15px; }
.ui-range-step:hover:not(:disabled) { background: var(--ui-olive-soft); }
.ui-range-track-shell { position: relative; display: grid; align-items: center; min-width: 0; }
.ui-range-center { position: absolute; z-index: 0; left: 50%; width: 1px; height: 12px; background: rgb(98 114 92 / 30%); transform: translateX(-50%); pointer-events: none; }
input[type="range"] { position: relative; z-index: 1; width: 100%; height: 22px; margin: 0; appearance: none; background: transparent; cursor: pointer; }
input[type="range"]::-webkit-slider-runnable-track { height: 4px; border-radius: 999px; background: linear-gradient(to right, var(--ui-olive-focus) 0 var(--ui-range-progress), var(--ui-range-track) var(--ui-range-progress) 100%); }
input[type="range"]::-webkit-slider-thumb { width: 14px; height: 14px; margin-top: -5px; border: 2px solid var(--ui-control-surface); border-radius: 50%; appearance: none; background: var(--ui-olive-selected); box-shadow: 0 1px 4px rgb(42 53 40 / 20%); }
input[type="range"]::-moz-range-track { height: 4px; border-radius: 999px; background: var(--ui-range-track); }
input[type="range"]::-moz-range-progress { height: 4px; border-radius: 999px; background: var(--ui-olive-focus); }
input[type="range"]::-moz-range-thumb { width: 14px; height: 14px; border: 2px solid var(--ui-control-surface); border-radius: 50%; background: var(--ui-olive-selected); box-shadow: 0 1px 4px rgb(42 53 40 / 20%); }
input[type="range"]:focus-visible { outline: none; }
input[type="range"]:focus-visible::-webkit-slider-thumb { box-shadow: var(--ui-focus-shadow); }
input[type="range"]:focus-visible::-moz-range-thumb { box-shadow: var(--ui-focus-shadow); }
</style>
