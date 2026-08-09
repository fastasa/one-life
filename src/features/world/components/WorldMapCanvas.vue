<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";

import type { DevelopmentLifeSnapshot } from "../../../../shared/contracts/life";
import type { SceneObject } from "../../../../shared/contracts/scene";
import type { SimulationRuntimeSnapshot } from "../../../../shared/contracts/simulation";
import { actionParallelEfficiency } from "../../../../shared/rules/actionProgress";
import { projectWorldLighting } from "../../../../shared/rules/worldLighting";

export type MapSelection = { kind: "character" | "object"; id: string; label: string };

const props = defineProps<{
  snapshot: DevelopmentLifeSnapshot;
  runtime: SimulationRuntimeSnapshot | null;
}>();

const emit = defineEmits<{
  selection: [items: MapSelection[]];
  move: [target: { xMeters: number; yMeters: number }, appendWaypoint: boolean];
}>();

const canvas = ref<HTMLCanvasElement | null>(null);
const camera = { x: 5, y: 5, zoom: 1 };
const selected = new Set<string>();
const pointer = {
  mode: null as null | "pan" | "select",
  startX: 0,
  startY: 0,
  x: 0,
  y: 0,
};
let resizeObserver: ResizeObserver | null = null;
let frame = 0;
let terrainPattern: CanvasPattern | null = null;
let runtimeReceivedAt = performance.now();
const MAX_VISUAL_EXTRAPOLATION_MILLISECONDS = 1_500;

const texturePaths: Record<string, string> = {
  "world.terrain.olive_grass.v3": "/assets/world/terrain-olive-grass-v3.png",
  "first_room.floor.wood.v1": "/assets/first-room/floor-wood-v1.png",
  "first_room.surface.rug.v1": "/assets/first-room/surface-rug-v1.png",
  "first_room.wall.stone.v1": "/assets/first-room/wall-stone-v1.png",
  "first_room.furniture.cabinet.v1": "/assets/first-room/furniture-cabinet-v1.png",
  "first_room.furniture.mechanism.v1": "/assets/first-room/furniture-mechanism-v1.png",
  "first_room.object.box.v1": "/assets/first-room/object-box-v1.png",
  "first_room.item.note.v1": "/assets/first-room/item-note-v1.png",
  "first_room.item.ring.v1": "/assets/first-room/item-ring-v1.png",
  "first_room.effect.alarm.v1": "/assets/first-room/effect-alarm-v1.png",
};
const textures = new Map<string, HTMLImageElement>();

const scheduleDraw = () => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(draw);
};

const loadTextures = () => {
  for (const [key, path] of Object.entries(texturePaths)) {
    const image = new Image();
    image.onload = () => {
      if (key === "world.terrain.olive_grass.v3") terrainPattern = null;
      scheduleDraw();
    };
    image.src = path;
    textures.set(key, image);
  }
};

const viewport = () => {
  const element = canvas.value;
  if (!element) return null;
  const bounds = element.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  if (element.width !== Math.round(bounds.width * ratio) || element.height !== Math.round(bounds.height * ratio)) {
    element.width = Math.round(bounds.width * ratio);
    element.height = Math.round(bounds.height * ratio);
  }
  const context = element.getContext("2d");
  if (!context) return null;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.imageSmoothingEnabled = false;
  return { context, width: bounds.width, height: bounds.height };
};

const scale = () => 64 * camera.zoom;
const worldToScreen = (point: { xMeters: number; yMeters: number }, width: number, height: number) => ({
  x: width / 2 + (point.xMeters - camera.x) * scale(),
  y: height / 2 - (point.yMeters - camera.y) * scale(),
});
const screenToWorld = (x: number, y: number, width: number, height: number) => ({
  xMeters: camera.x + (x - width / 2) / scale(),
  yMeters: camera.y - (y - height / 2) / scale(),
});

const polygonBounds = (points: { x: number; y: number }[]) => {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
};

const objectSize = (object: SceneObject) => {
  if (object.collider.shape === "rectangle") return { width: object.collider.widthMeters, height: object.collider.heightMeters };
  if (object.collider.shape === "circle") return { width: object.collider.radiusMeters * 2, height: object.collider.radiusMeters * 2 };
  const xs = object.collider.points.map((point) => point.xMeters);
  const ys = object.collider.points.map((point) => point.yMeters);
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
};

const visualSpatial = (characterId: string, fallback: DevelopmentLifeSnapshot["characters"][number]["spatial"]) => {
  const runtime = props.runtime;
  const spatial = runtime?.spatialStates.find((item) => item.characterId === characterId) ?? fallback;
  const action = runtime?.actions.find((item) =>
    item.actorId === characterId && item.pathId && (item.status === "planned" || item.status === "running"));
  const path = action?.pathId ? runtime?.movementPaths.find((item) => item.id === action.pathId) : null;
  if (!runtime?.connected || !action || !path || path.points.length < 2) return spatial;
  const extrapolatedWorldSeconds = Math.min(
    MAX_VISUAL_EXTRAPOLATION_MILLISECONDS,
    Math.max(0, performance.now() - runtimeReceivedAt),
  ) / 1_000 * runtime.clock.effectiveTimeScale;
  const actorActions = runtime.actions.filter((item) => item.actorId === characterId);
  const progress = Math.min(1, action.progress
    + extrapolatedWorldSeconds / action.durationWorldSeconds * actionParallelEfficiency(action, actorActions));
  const elapsed = progress * path.estimatedWorldSeconds;
  let segmentIndex = path.points.findIndex((point) => point.cumulativeSeconds >= elapsed);
  if (segmentIndex <= 0) segmentIndex = 1;
  if (segmentIndex >= path.points.length) segmentIndex = path.points.length - 1;
  const start = path.points[segmentIndex - 1]!;
  const end = path.points[segmentIndex]!;
  const duration = end.cumulativeSeconds - start.cumulativeSeconds;
  const ratio = duration <= 0 ? 1 : Math.max(0, Math.min(1, (elapsed - start.cumulativeSeconds) / duration));
  return {
    ...spatial,
    xMeters: start.xMeters + (end.xMeters - start.xMeters) * ratio,
    yMeters: start.yMeters + (end.yMeters - start.yMeters) * ratio,
    facingDegrees: Math.atan2(end.yMeters - start.yMeters, end.xMeters - start.xMeters) * 180 / Math.PI,
  };
};

const characters = () => props.snapshot.characters.map((character) => {
  const spatial = props.runtime?.spatialStates.find((item) => item.characterId === character.identity.id) ?? character.spatial;
  return { character, spatial: visualSpatial(character.identity.id, spatial) };
});

const visibleObjects = () => props.snapshot.scene.objects.filter((object) => {
  const runtime = props.runtime?.objectStates.find((item) => item.objectKey === object.key);
  return (runtime?.projectionVisibility ?? object.projectionVisibility) !== "hidden";
});

const draw = () => {
  const view = viewport();
  if (!view) return;
  const { context, width, height } = view;
  context.clearRect(0, 0, width, height);

  const terrain = textures.get("world.terrain.olive_grass.v3");
  if (!terrainPattern && terrain?.complete) terrainPattern = context.createPattern(terrain, "repeat");
  context.fillStyle = terrainPattern ?? "#747858";
  context.fillRect(0, 0, width, height);

  for (const surface of props.snapshot.scene.surfaces) {
    const points = surface.polygon.map((point) => worldToScreen(point, width, height));
    const bounds = polygonBounds(points);
    const texture = textures.get(surface.assetKey);
    if (texture?.complete) context.drawImage(texture, bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
    else {
      context.fillStyle = "#6c5b45";
      context.beginPath();
      points.forEach((point, index) => index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y));
      context.closePath();
      context.fill();
    }
  }

  const lighting = projectWorldLighting(props.runtime?.clock.worldTime ?? props.snapshot.clock.worldTime);
  if (lighting.sunVisible) {
    context.fillStyle = "rgb(24 30 24 / 20%)";
    for (const object of visibleObjects().filter((item) => ["wall", "furniture"].includes(item.kind))) {
      const center = worldToScreen(object.position, width, height);
      const size = objectSize(object);
      const dx = lighting.shadowDirection.x * lighting.shadowLengthMeters * scale();
      const dy = -lighting.shadowDirection.y * lighting.shadowLengthMeters * scale();
      context.fillRect(center.x - size.width * scale() / 2 + dx, center.y - size.height * scale() / 2 + dy, size.width * scale(), size.height * scale());
    }
  }

  for (const object of visibleObjects()) {
    if (object.state.carrierCharacterId) continue;
    const center = worldToScreen(object.position, width, height);
    const size = objectSize(object);
    const texture = textures.get(object.assetKey);
    context.save();
    context.translate(center.x, center.y);
    context.rotate(-object.rotationDegrees * Math.PI / 180);
    if (texture?.complete) context.drawImage(texture, -size.width * scale() / 2, -size.height * scale() / 2, size.width * scale(), size.height * scale());
    else {
      context.fillStyle = "#665642";
      context.fillRect(-size.width * scale() / 2, -size.height * scale() / 2, size.width * scale(), size.height * scale());
    }
    context.restore();
    if (selected.has(`object:${object.key}`)) {
      context.strokeStyle = "#f1df83";
      context.lineWidth = 2;
      context.strokeRect(center.x - size.width * scale() / 2 - 5, center.y - size.height * scale() / 2 - 5, size.width * scale() + 10, size.height * scale() + 10);
    }
  }

  for (const { character, spatial } of characters()) {
    const center = worldToScreen(spatial, width, height);
    const radius = Math.max(13, spatial.occupancyRadiusMeters * scale());
    context.beginPath();
    context.fillStyle = character.control.controlMode === "player_direct" ? "#d68b5b" : "#70aaa5";
    context.arc(center.x, center.y, radius, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = selected.has(`character:${character.identity.id}`) ? "#f1df83" : "#f4eee0";
    context.lineWidth = selected.has(`character:${character.identity.id}`) ? 3 : 2;
    context.stroke();
    context.fillStyle = "#f4eee0";
    context.font = "13px Microsoft YaHei";
    context.textAlign = "center";
    context.fillText(character.identity.name, center.x, center.y + radius + 17);
  }

  context.save();
  context.globalCompositeOperation = "multiply";
  context.fillStyle = `${lighting.ambientColor}66`;
  context.fillRect(0, 0, width, height);
  context.restore();

  if (pointer.mode === "select") {
    const left = Math.min(pointer.startX, pointer.x);
    const top = Math.min(pointer.startY, pointer.y);
    const selectionWidth = Math.abs(pointer.x - pointer.startX);
    const selectionHeight = Math.abs(pointer.y - pointer.startY);
    context.fillStyle = "rgb(98 114 92 / 18%)";
    context.strokeStyle = "#8aa17b";
    context.lineWidth = 1;
    context.fillRect(left, top, selectionWidth, selectionHeight);
    context.strokeRect(left, top, selectionWidth, selectionHeight);
  }
  if (props.runtime?.actions.some((action) =>
    action.pathId && (action.status === "planned" || action.status === "running"))) {
    frame = requestAnimationFrame(draw);
  } else {
    frame = 0;
  }
};

const localPoint = (event: MouseEvent | PointerEvent | WheelEvent) => {
  const bounds = canvas.value!.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top, width: bounds.width, height: bounds.height };
};

const onPointerDown = (event: PointerEvent) => {
  if (event.button !== 0 && event.button !== 1) return;
  const point = localPoint(event);
  pointer.mode = event.button === 1 ? "pan" : "select";
  pointer.startX = pointer.x = point.x;
  pointer.startY = pointer.y = point.y;
  canvas.value?.setPointerCapture(event.pointerId);
  event.preventDefault();
};

const onPointerMove = (event: PointerEvent) => {
  if (!pointer.mode) return;
  const point = localPoint(event);
  if (pointer.mode === "pan") {
    camera.x -= (point.x - pointer.x) / scale();
    camera.y += (point.y - pointer.y) / scale();
  }
  pointer.x = point.x;
  pointer.y = point.y;
  scheduleDraw();
};

const itemBounds = (kind: "character" | "object", id: string, width: number, height: number) => {
  if (kind === "character") {
    const value = characters().find(({ character }) => character.identity.id === id);
    if (!value) return null;
    const center = worldToScreen(value.spatial, width, height);
    return { left: center.x - 18, top: center.y - 18, right: center.x + 18, bottom: center.y + 18 };
  }
  const object = visibleObjects().find((item) => item.key === id);
  if (!object) return null;
  const center = worldToScreen(object.position, width, height);
  const size = objectSize(object);
  return { left: center.x - size.width * scale() / 2, top: center.y - size.height * scale() / 2, right: center.x + size.width * scale() / 2, bottom: center.y + size.height * scale() / 2 };
};

const onPointerUp = (event: PointerEvent) => {
  if (!pointer.mode) return;
  const mode = pointer.mode;
  const point = localPoint(event);
  pointer.x = point.x;
  pointer.y = point.y;
  pointer.mode = null;
  if (mode === "select") {
    const left = Math.min(pointer.startX, point.x);
    const top = Math.min(pointer.startY, point.y);
    const right = Math.max(pointer.startX, point.x);
    const bottom = Math.max(pointer.startY, point.y);
    const click = Math.hypot(point.x - pointer.startX, point.y - pointer.startY) < 6;
    const items: MapSelection[] = [
      ...characters().map(({ character }) => ({ kind: "character" as const, id: character.identity.id, label: character.identity.name })),
      ...visibleObjects().map((object) => ({ kind: "object" as const, id: object.key, label: object.displayName })),
    ].filter((item) => {
      const bounds = itemBounds(item.kind, item.id, point.width, point.height);
      if (!bounds) return false;
      if (click) return point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.top && point.y <= bounds.bottom;
      return bounds.right >= left && bounds.left <= right && bounds.bottom >= top && bounds.top <= bottom;
    });
    const finalItems = click ? items.slice(-1) : items;
    selected.clear();
    finalItems.forEach((item) => selected.add(`${item.kind}:${item.id}`));
    emit("selection", finalItems);
  }
  scheduleDraw();
};

const onContextMenu = (event: MouseEvent) => {
  event.preventDefault();
  const point = localPoint(event);
  emit("move", screenToWorld(point.x, point.y, point.width, point.height), event.shiftKey);
};

const onWheel = (event: WheelEvent) => {
  event.preventDefault();
  const point = localPoint(event);
  const before = screenToWorld(point.x, point.y, point.width, point.height);
  camera.zoom = Math.min(2.5, Math.max(0.45, camera.zoom * (event.deltaY < 0 ? 1.12 : 0.89)));
  const after = screenToWorld(point.x, point.y, point.width, point.height);
  camera.x += before.xMeters - after.xMeters;
  camera.y += before.yMeters - after.yMeters;
  scheduleDraw();
};

onMounted(() => {
  const bounds = props.snapshot.room.geometry.bounds;
  camera.x = (bounds.minX + bounds.maxX) / 2;
  camera.y = (bounds.minY + bounds.maxY) / 2;
  loadTextures();
  resizeObserver = new ResizeObserver(scheduleDraw);
  if (canvas.value) resizeObserver.observe(canvas.value);
  scheduleDraw();
});
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  cancelAnimationFrame(frame);
});
watch(() => props.snapshot, scheduleDraw);
watch(() => props.runtime, () => {
  runtimeReceivedAt = performance.now();
  scheduleDraw();
});
</script>

<template>
  <canvas
    ref="canvas"
    class="world-map"
    aria-label="世界地图；左键选择或框选，中键拖动，右键移动，滚轮缩放"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @contextmenu="onContextMenu"
    @wheel="onWheel"
  />
</template>

<style scoped>
.world-map {
  display: block;
  width: 100%;
  height: 100%;
  cursor: default;
  touch-action: none;
}
</style>
