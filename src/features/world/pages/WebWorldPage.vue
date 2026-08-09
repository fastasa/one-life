<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

import type { TimeScale } from "../../../../shared/contracts/simulation";
import { projectWorldLighting } from "../../../../shared/rules/worldLighting";
import UiIcon from "../../../shared/ui/UiIcon.vue";
import { useDeveloperStore } from "../../developer/stores/developerStore";
import WorldMapCanvas, { type MapSelection } from "../components/WorldMapCanvas.vue";
import WorldTimeScaleControl from "../components/WorldTimeScaleControl.vue";

const store = useDeveloperStore();
const selectedItems = ref<MapSelection[]>([]);
const input = ref("");
const messagesOpen = ref(false);
const sending = ref(false);
const movementMode = ref<"walk" | "run">("walk");
const pendingWaypoints = ref<{ xMeters: number; yMeters: number }[]>([]);
const lastNonZeroTimeScale = ref<TimeScale>(1);
const selectedTimeScale = computed<TimeScale>(() => store.runtime?.clock.selectedTimeScale ?? 1);
const lighting = computed(() => store.runtime || store.snapshot
  ? projectWorldLighting(store.runtime?.clock.worldTime ?? store.snapshot!.clock.worldTime)
  : null);
const clockLabel = computed(() => {
  const minutes = lighting.value?.timeOfDayMinutes;
  return minutes === undefined ? "--:--" : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
});
const phase = computed(() => ({
  dawn: { icon: "sunrise", label: "黎明" },
  day: { icon: "sun", label: "白天" },
  dusk: { icon: "sunset", label: "黄昏" },
  night: { icon: "moon", label: "夜晚" },
}[lighting.value?.phase ?? "night"]));
const playerCharacter = computed(() => store.snapshot?.characters.find((character) => character.control.controlMode === "player_direct") ?? null);
const messages = computed(() => store.conversation?.messages.slice(-30) ?? []);

const initialize = async () => {
  await store.initialize();
  if (!store.snapshot && store.lives[0]) await store.loadLife(store.lives[0].id);
};

const handleSelection = (items: MapSelection[]) => {
  selectedItems.value = items;
  if (items.length === 0) messagesOpen.value = false;
};

const handleMove = async (target: { xMeters: number; yMeters: number }, appendWaypoint: boolean) => {
  const actor = playerCharacter.value;
  if (!actor) return;
  if (appendWaypoint) {
    pendingWaypoints.value.push(target);
    return;
  }
  const waypoints = pendingWaypoints.value.splice(0);
  await store.moveCharacter({
    actorId: actor.identity.id,
    idempotencyKey: crypto.randomUUID(),
    mode: movementMode.value,
    effort: "normal",
    target,
    waypoints,
  });
};

const submitSpeech = async () => {
  const content = input.value.trim();
  const actor = playerCharacter.value;
  if (!content || !actor || sending.value) return;
  input.value = "";
  messagesOpen.value = true;
  sending.value = true;
  try {
    await store.submitConversationEntry({
      entryType: "map_speech",
      actorId: actor.identity.id,
      idempotencyKey: crypto.randomUUID(),
      content,
      volume: "normal",
      targetCharacterId: null,
    });
  } finally {
    sending.value = false;
  }
};

const setTimeScale = async (value: TimeScale) => {
  if (value > 0) lastNonZeroTimeScale.value = value;
  await store.setTimeScale(value);
};

const isInteractiveTarget = (target: EventTarget | null) => target instanceof HTMLElement
  && Boolean(target.closest("input, textarea, select, button, a, [contenteditable='true']"));

const handleGlobalKeydown = (event: KeyboardEvent) => {
  if (event.code !== "Space" || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (isInteractiveTarget(event.target)) return;
  event.preventDefault();
  void setTimeScale(selectedTimeScale.value === 0 ? lastNonZeroTimeScale.value : 0);
};

const handleWorldPointerDown = (event: PointerEvent) => {
  const target = event.target;
  if (target instanceof HTMLElement && target.closest(".conversation")) return;
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) active.blur();
};

watch(selectedTimeScale, (value) => {
  if (value > 0) lastNonZeroTimeScale.value = value;
}, { immediate: true });

onMounted(async () => {
  window.addEventListener("keydown", handleGlobalKeydown);
  await initialize();
});
onBeforeUnmount(() => window.removeEventListener("keydown", handleGlobalKeydown));
</script>

<template>
  <main class="world-shell" @keydown.esc="messagesOpen = false" @pointerdown.capture="handleWorldPointerDown">
    <WorldMapCanvas
      v-if="store.snapshot"
      :snapshot="store.snapshot"
      :runtime="store.runtime"
      @selection="handleSelection"
      @move="handleMove"
    />
    <div v-else class="world-placeholder" aria-live="polite">
      {{ store.busy ? "正在载入世界…" : "尚未载入人生" }}
    </div>

    <p v-if="store.error" class="error-toast">{{ store.error }}</p>

    <section v-if="selectedItems.length" class="selection-panel" aria-label="当前选择">
      <strong>{{ selectedItems.length === 1 ? selectedItems[0]?.label : `已选中 ${selectedItems.length} 项` }}</strong>
      <span v-if="selectedItems.length > 1">{{ selectedItems.slice(0, 5).map((item) => item.label).join("、") }}</span>
    </section>

    <section class="world-status" aria-label="世界状态">
      <UiIcon class="connection-dot" :class="{ offline: !store.runtime?.connected }" name="circle" :size="9" :title="store.runtime?.connected ? '世界已连接' : '世界未连接'" />
      <time>{{ clockLabel }}</time>
      <UiIcon :name="phase.icon" :size="16" :title="phase.label" />
      <button
        type="button"
        class="mode-button"
        :aria-label="movementMode === 'walk' ? '当前步行；点击切换跑步' : '当前跑步；点击切换步行'"
        :title="movementMode === 'walk' ? '当前步行；点击切换跑步' : '当前跑步；点击切换步行'"
        @click="movementMode = movementMode === 'walk' ? 'run' : 'walk'"
      ><UiIcon :name="movementMode === 'walk' ? 'footprints' : 'rabbit'" :size="15" /></button>
    </section>
    <WorldTimeScaleControl :model-value="selectedTimeScale" :disabled="store.busy" @change="setTimeScale" />

    <nav class="world-tools" aria-label="辅助入口">
      <RouterLink to="/native" aria-label="原生客户端" title="原生客户端"><UiIcon name="download" :size="16" /></RouterLink>
      <RouterLink to="/developer" aria-label="开发后台" title="开发后台"><UiIcon name="wrench" :size="16" /></RouterLink>
      <RouterLink to="/developer/models" aria-label="模型配置" title="模型配置"><UiIcon name="sliders-horizontal" :size="16" /></RouterLink>
    </nav>

    <section class="conversation" :class="{ expanded: messagesOpen }">
      <button
        type="button"
        class="message-handle"
        :aria-expanded="messagesOpen"
        aria-controls="web-world-messages"
        aria-label="展开或收起消息记录"
        @click="messagesOpen = !messagesOpen"
      />
      <div v-if="messagesOpen" id="web-world-messages" class="messages" aria-live="polite">
        <p v-for="message in messages" :key="message.id">
          <span>[{{ { player: "用户", character: "角色", world: "世界", action: "执行" }[message.type] }}]</span>
          {{ message.content }}
        </p>
      </div>
      <form class="speech-row" @submit.prevent="submitSpeech">
        <input v-model="input" maxlength="2000" placeholder="输入你想说的话" aria-label="地图内说话" />
        <button type="submit" class="send-button" aria-label="发送" title="发送" :disabled="!input.trim() || sending"><UiIcon name="send" :size="15" /></button>
      </form>
    </section>
  </main>
</template>

<style scoped>
.world-shell { position: fixed; inset: 0; overflow: hidden; color: #303630; background: #747858; }
.world-placeholder { display: grid; width: 100%; height: 100%; place-items: center; color: #f8f7f1; background: url('/assets/world/terrain-olive-grass-v3.png') repeat; }
.error-toast { position: fixed; z-index: 5; top: 66px; left: 50%; max-width: min(520px, calc(100vw - 32px)); margin: 0; padding: 9px 12px; border: 1px solid rgb(130 70 56 / 30%); border-radius: 7px; color: #824638; background: rgb(247 245 237 / 96%); transform: translateX(-50%); }
.world-status { position: fixed; z-index: 4; top: 10px; right: 54px; display: flex; align-items: center; gap: 7px; height: 36px; padding: 3px 5px 3px 9px; border: 1px solid var(--ui-control-border); border-radius: 999px; background: rgb(247 245 237 / 94%); box-shadow: 0 5px 16px rgb(36 43 35 / 9%); }
.connection-dot { color: #62725c; font-size: 10px; }.connection-dot.offline { color: #9b5c4d; }
.world-status time { width: 44px; font-size: 12px; font-variant-numeric: tabular-nums; }
.world-status button { display: grid; width: 28px; height: 28px; padding: 0; border-radius: 50%; place-items: center; }
.mode-button { color: #596258; background: var(--ui-control-muted); }
.world-tools { position: fixed; z-index: 4; top: 50%; right: 10px; display: grid; gap: 3px; padding: 5px; border: 1px solid rgb(65 72 65 / 20%); border-radius: 8px; background: rgb(247 245 237 / 94%); transform: translateY(-50%); }
.world-tools a { display: grid; width: 30px; height: 30px; border-radius: 6px; color: #596258; text-decoration: none; place-items: center; }
.world-tools a:hover { background: var(--ui-olive-soft); }
.selection-panel { position: fixed; z-index: 4; top: 50%; left: 10px; display: grid; max-width: 240px; gap: 4px; padding: 10px 12px; border: 1px solid rgb(65 72 65 / 22%); border-radius: 8px; background: rgb(247 245 237 / 94%); transform: translateY(-50%); }
.selection-panel strong { font-size: 13px; font-weight: 500; }.selection-panel span { color: #747b73; font-size: 11px; }
.conversation { position: fixed; z-index: 4; bottom: 12px; left: 50%; width: min(760px, calc(100vw - 96px)); padding: 8px 10px 10px; border: 1px solid rgb(65 72 65 / 22%); border-radius: 8px; background: rgb(247 245 237 / 96%); box-shadow: 0 8px 24px rgb(36 43 35 / 10%); transform: translateX(-50%); }
.conversation.expanded { padding-top: 7px; }
.message-handle { position: absolute; top: -7px; left: 8%; width: 84%; height: 7px; padding: 0; border-radius: 4px 4px 0 0; background: #62725c; }
.message-handle:hover, .message-handle:focus-visible { background: #7d8f72; }
.messages { max-height: 180px; margin: 0 0 8px; padding: 5px 4px 8px; overflow-y: auto; border-bottom: 1px solid rgb(65 72 65 / 14%); }
.messages p { margin: 0 0 6px; font-size: 13px; line-height: 1.45; }.messages span { color: #62725c; }
.speech-row { display: grid; grid-template-columns: 1fr auto; gap: 7px; }
.speech-row input { display: block; min-height: 34px; color: var(--ui-text); background: var(--ui-control-surface); visibility: visible; opacity: 1; }
.send-button { display: grid; width: 34px; height: 34px; padding: 0; border-radius: 6px; color: #f8f7f1; background: var(--ui-olive-selected); place-items: center; }
.send-button:hover:not(:disabled) { color: #fff; background: var(--ui-olive-selected); }
.conversation:focus-within { border-color: var(--ui-olive-focus); box-shadow: var(--ui-focus-shadow), 0 8px 24px rgb(36 43 35 / 10%); }
@media (max-width: 680px) {
  .world-status { right: 52px; }
  .conversation { width: calc(100vw - 76px); }
  .world-tools { right: 7px; }
}
</style>
