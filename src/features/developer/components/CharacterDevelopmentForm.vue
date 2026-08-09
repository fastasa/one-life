<script setup lang="ts">
import { computed } from "vue";

import {
  DEVELOPER_CHARACTER_MAX_STARTING_AGE_YEARS,
  type CharacterCatalogs,
  type DeveloperCharacterInput,
} from "../../../../shared/contracts/character";
import { DOMAIN_LABELS, TENDENCY_LABELS, synchronizeBodyPlan } from "../characterDraft";
import { vAutoGrow } from "../../../shared/ui/autoGrow";
import UiDisclosure from "../../../shared/ui/UiDisclosure.vue";
import UiRangeField from "../../../shared/ui/UiRangeField.vue";

const props = defineProps<{
  title: string;
  draft: DeveloperCharacterInput;
  catalogs: CharacterCatalogs;
}>();

const skillGroups = computed(() => {
  const groups = new Map<string, typeof props.catalogs.skills>();
  for (const definition of props.catalogs.skills) {
    const current = groups.get(definition.domain) ?? [];
    current.push(definition);
    groups.set(definition.domain, current);
  }
  return [...groups.entries()];
});

const conditionEnabled = (conditionKey: "fracture" | "unconscious") =>
  props.draft.body.conditions.some((condition) => condition.conditionKey === conditionKey);

const toggleCondition = (conditionKey: "fracture" | "unconscious", enabled: boolean) => {
  props.draft.body.conditions = props.draft.body.conditions.filter((condition) => condition.conditionKey !== conditionKey);
  if (!enabled) return;
  props.draft.body.conditions.push(
    conditionKey === "fracture"
      ? {
          definitionKey: "left_lower_leg",
          conditionKey: "fracture",
          affectedTissueKey: "bone",
          severity: 60,
          pain: 65,
          bleedingRateMlPerMin: 0,
          infectionLevel: 0,
        }
      : {
          definitionKey: "brain",
          conditionKey: "unconscious",
          affectedTissueKey: "nervous",
          severity: 100,
          pain: 0,
          bleedingRateMlPerMin: 0,
          infectionLevel: 0,
        },
  );
};
</script>

<template>
  <section class="character-editor">
    <header>
      <div>
        <span>{{ draft.controlMode === "player_direct" ? "直接控制" : "自主行动" }}</span>
        <h3>{{ title }}</h3>
      </div>
    </header>

    <div class="field-grid">
      <label>姓名<input v-model.trim="draft.name" required maxlength="100" /></label>
      <label>出生性别
        <select v-model="draft.sexAtBirth" @change="synchronizeBodyPlan(draft)">
          <option value="female">女</option><option value="male">男</option>
        </select>
      </label>
      <label>起始年龄（岁）<input v-model.number="draft.startingAgeYears" type="number" min="0" :max="DEVELOPER_CHARACTER_MAX_STARTING_AGE_YEARS" step="1" required /></label>
      <label>占位半径（米）<input v-model.number="draft.occupancyRadiusMeters" type="number" min="0.15" max="0.6" step="0.01" /></label>
      <label>身体发育度<input v-model.number="draft.body.baseDevelopment" type="number" min="0" max="100" /></label>
      <label>身体完整度<input v-model.number="draft.body.baseIntegrity" type="number" min="0" max="100" /></label>
      <label>视野角度<input v-model.number="draft.senses.fieldOfViewDegrees" type="number" min="10" max="360" step="5" /></label>
      <label>最远视距（米）<input v-model.number="draft.senses.maxVisionMeters" type="number" min="0.1" max="100" step="0.1" /></label>
      <label>视觉灵敏度<input v-model.number="draft.senses.visionSensitivity" type="number" min="0" max="100" /></label>
      <label>听觉灵敏度<input v-model.number="draft.senses.hearingSensitivity" type="number" min="0" max="100" /></label>
    </div>

    <label>表达设定
      <textarea v-auto-grow v-model.trim="draft.expressionNotes" maxlength="4000" rows="3" />
    </label>

    <UiDisclosure title="决策倾向" :count="`${draft.decisionTendencies.length} 项`">
      <div class="tendency-grid">
        <label v-for="item in draft.decisionTendencies" :key="item.key">
          <span>{{ TENDENCY_LABELS[item.key] ?? item.key }}：{{ item.value }}</span>
          <UiRangeField v-model="item.value" :label="TENDENCY_LABELS[item.key] ?? item.key" />
        </label>
      </div>
    </UiDisclosure>

    <UiDisclosure title="身体状态" count="逐项伤情">
      <div class="condition-toggles">
        <label><input type="checkbox" :checked="conditionEnabled('fracture')" @change="toggleCondition('fracture', ($event.target as HTMLInputElement).checked)" /> 左小腿骨折（60）</label>
        <label><input type="checkbox" :checked="conditionEnabled('unconscious')" @change="toggleCondition('unconscious', ($event.target as HTMLInputElement).checked)" /> 昏迷（阻断自主行动）</label>
      </div>
    </UiDisclosure>

    <UiDisclosure class="skills" title="技能与三档天赋" :count="`${draft.skills.length} 项`">
      <section v-for="[domain, definitions] in skillGroups" :key="domain">
        <h4>{{ DOMAIN_LABELS[domain] ?? domain }}</h4>
        <div class="skill-row headings"><span>技能</span><span>等级</span><span>天赋</span></div>
        <div v-for="definition in definitions" :key="definition.key" class="skill-row">
          <span :title="definition.description">{{ definition.displayName }}</span>
          <input v-model.number="draft.skills.find((item) => item.skillKey === definition.key)!.level" type="number" min="0" max="20" />
          <select v-model="draft.skills.find((item) => item.skillKey === definition.key)!.talent">
            <option value="ordinary">普通</option><option value="gifted">擅长</option><option value="exceptional">卓越</option>
          </select>
        </div>
      </section>
    </UiDisclosure>
  </section>
</template>

<style scoped>
.character-editor { display: grid; gap: 14px; padding: 16px 0; border-top: 1px solid var(--ui-control-border); }
header { display: flex; justify-content: space-between; gap: 12px; }
header span { color: #7a8179; font-size: 11px; }
header h3 { margin: 3px 0 0; font-size: 16px; font-weight: 500; }
.character-editor label { display: grid; gap: 5px; color: #5e655d; font-size: 12px; }
.field-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
textarea { min-height: 74px; max-height: 220px; }
.tendency-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-top: 12px; }
.condition-toggles { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 12px; }
.condition-toggles label { display: flex; gap: 7px; align-items: center; }
.condition-toggles input { width: auto; }
.skills section { margin-top: 14px; }
.skills h4 { margin: 0 0 6px; color: var(--ui-olive-selected); font-size: 13px; font-weight: 500; }
.skill-row { display: grid; grid-template-columns: minmax(100px, 1fr) 62px 88px; gap: 8px; align-items: center; margin: 5px 0; }
.skill-row input, .skill-row select { padding: 6px; }
.headings { color: #7f867e; font-size: 11px; }
@media (max-width: 640px) { .field-grid, .tendency-grid { grid-template-columns: 1fr; } header { display: block; } }
@media (max-width: 420px) { .skill-row { grid-template-columns: minmax(70px, 1fr) 50px 72px; gap: 5px; } .skill-row input, .skill-row select { padding: 5px; } }
</style>
