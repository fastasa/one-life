<script setup lang="ts">
import { computed, ref } from "vue";

import type { BodyPartCatalogEntrySchema, DevelopmentCharacterSnapshot } from "../../../../shared/contracts/character";
import type { z } from "zod";

const props = defineProps<{
  character: DevelopmentCharacterSnapshot;
  bodyPartCatalog: Array<z.infer<typeof BodyPartCatalogEntrySchema>>;
}>();
const showAll = ref(false);
const catalogByKey = computed(() => new Map(props.bodyPartCatalog.map((part) => [part.key, part])));
const conditionsByPart = computed(() => {
  const result = new Map<string, DevelopmentCharacterSnapshot["bodyConditions"]>();
  for (const condition of props.character.bodyConditions) {
    const current = result.get(condition.bodyPartId) ?? [];
    current.push(condition);
    result.set(condition.bodyPartId, current);
  }
  return result;
});
const rows = computed(() => props.character.bodyParts.filter((part) => {
  if (showAll.value) return true;
  return part.integrity < 100 || !part.present || (conditionsByPart.value.get(part.id)?.length ?? 0) > 0 || catalogByKey.value.get(part.definitionKey)?.parentKey === null;
}));
</script>

<template>
  <section class="health-panel">
    <header><h3>身体健康栏</h3><label><input v-model="showAll" type="checkbox" /> 全部 {{ character.bodyParts.length }} 个部位</label></header>
    <div class="capabilities">
      <span v-for="capability in character.bodyCapabilities" :key="capability.key" :class="capability.status">
        {{ capability.key }} {{ Math.round(capability.factor * 100) }}%
      </span>
    </div>
    <div class="table-scroll">
      <table>
        <thead><tr><th>部位</th><th>发育</th><th>完整</th><th>状态</th><th>尺寸（长×宽×厚 / 重）</th></tr></thead>
        <tbody>
          <tr v-for="part in rows" :key="part.id">
            <td>{{ catalogByKey.get(part.definitionKey)?.displayName ?? part.definitionKey }}</td>
            <td>{{ part.development }}</td><td>{{ part.integrity }}</td>
            <td>{{ conditionsByPart.get(part.id)?.map((item) => `${item.conditionKey} ${item.severity}`).join('；') || (part.present ? '健康' : '缺失') }}</td>
            <td>{{ part.lengthMm ?? '—' }}×{{ part.widthMm ?? '—' }}×{{ part.thicknessMm ?? '—' }} / {{ part.weightGrams ?? '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.health-panel { display: grid; gap: 10px; padding-top: 8px; border-top: 1px solid rgb(65 72 65 / 14%); }
header { display: flex; align-items: center; justify-content: space-between; }
h3 { margin: 0; font-size: 14px; font-weight: 500; }
header label { display: flex; grid-auto-flow: column; align-items: center; font-size: 11px; }
header input { width: auto; }
.capabilities { display: flex; flex-wrap: wrap; gap: 5px; }
.capabilities span { padding: 3px 6px; border-radius: 4px; color: #4f5b4f; background: var(--ui-olive-soft); font-size: 10px; }
.capabilities .impaired { color: #775e2d; background: #eee4c9; }
.capabilities .blocked { color: #834a3e; background: #f0dcd6; }
.table-scroll { max-height: 280px; overflow: auto; }
table { width: 100%; border-collapse: collapse; font-size: 11px; }
th, td { padding: 6px; border-bottom: 1px solid rgb(65 72 65 / 10%); text-align: left; }
th { position: sticky; top: 0; color: #6d756d; background: #efeee7; font-weight: 500; }
</style>
