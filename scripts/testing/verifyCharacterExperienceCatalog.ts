import {
  CharacterEventAspectKeySchema,
  CharacterEventCircumstanceKeySchema,
  CharacterEventMotivationKeySchema,
  CharacterEventOutcomeKeySchema,
} from "../../shared/contracts/characterEvent";
import { CORE_CHARACTER_EVENT_ACTIONS, resolveCharacterEventActions } from "../../server/modules/simulation/characters/events/characterEventActionCatalog";
import { CHARACTER_EVENT_MANNER_DEFINITIONS } from "../../server/modules/simulation/characters/events/characterEventPredicateCatalog";
import { CHARACTER_EXPERIENCE_TIME_PREDICATES } from "../../server/modules/simulation/characters/events/characterExperienceRenderer";
import { SKILL_DEFINITIONS } from "../../server/modules/simulation/characters/skillCatalog";

const actions = resolveCharacterEventActions();
if (actions.length !== 106) throw new Error(`通用人物经历动作数量异常：${actions.length}`);
if (new Set(actions.map((action) => action.key)).size !== actions.length) {
  throw new Error("通用人物经历动作键存在重复");
}
if (CHARACTER_EVENT_MANNER_DEFINITIONS.length !== 48) {
  throw new Error(`人物经历方式谓词数量异常：${CHARACTER_EVENT_MANNER_DEFINITIONS.length}`);
}
const usedSkills = new Set(CORE_CHARACTER_EVENT_ACTIONS.flatMap((action) => action.relatedSkillKeys));
const missingSkills = SKILL_DEFINITIONS.filter((skill) => !usedSkills.has(skill.key)).map((skill) => skill.key);
if (missingSkills.length > 0) throw new Error(`人物经历动作没有覆盖受控技能：${missingSkills.join("、")}`);
const unsafeParticipantActions = actions.filter(
  (action) => action.participantRole !== null && action.generationMode !== "authored_only",
);
if (unsafeParticipantActions.length > 0) {
  throw new Error(`跨人物动作错误开放随机生成：${unsafeParticipantActions.map((action) => action.key).join("、")}`);
}
const capacityConstrainedActions = actions.filter((action) =>
  action.objectSlots.some((objectSlot) => objectSlot.containsRole !== null));
if (capacityConstrainedActions.length < 3) {
  throw new Error("收纳、取出与藏匿动作没有完整接入容器容量真值");
}
const sameTypeConstrainedActions = actions.filter((action) =>
  action.objectSlots.some((objectSlot) => objectSlot.sameTypeAsRole !== null));
if (sameTypeConstrainedActions.length < 1) throw new Error("同类比对动作缺少正式类型约束");

console.log(JSON.stringify({
  ok: true,
  actionRoots: actions.length,
  categories: [...new Set(actions.map((action) => action.categoryKey))].sort(),
  skillsCovered: usedSkills.size,
  mannerPredicates: CHARACTER_EVENT_MANNER_DEFINITIONS.length,
  aspectPredicates: CharacterEventAspectKeySchema.options.length,
  circumstancePredicates: CharacterEventCircumstanceKeySchema.options.length,
  motivationPredicates: CharacterEventMotivationKeySchema.options.length,
  outcomePredicates: CharacterEventOutcomeKeySchema.options.length,
  timePredicates: CHARACTER_EXPERIENCE_TIME_PREDICATES.length,
  multiObjectActions: actions.filter((action) => action.objectSlots.length >= 2).length,
  capacityConstrainedActions: capacityConstrainedActions.length,
  sameTypeConstrainedActions: sameTypeConstrainedActions.length,
  authoredParticipantActions: actions.filter((action) => action.participantRole !== null).length,
}));
