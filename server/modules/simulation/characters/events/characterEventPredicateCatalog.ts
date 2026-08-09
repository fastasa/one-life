import type {
  CharacterEventAspectKey,
  CharacterEventCircumstanceKey,
  CharacterEventLifeStageKey,
  CharacterEventMannerKey,
  CharacterEventMotivationKey,
  CharacterEventObjectReference,
  CharacterEventParticipantReference,
  CharacterEventPredicateSet,
} from "../../../../../shared/contracts/characterEvent";
import type { SeededRandom } from "../generation/seededRandom";

export type CharacterEventMannerDimension =
  | "pace"
  | "care"
  | "competence"
  | "method"
  | "social"
  | "strategy"
  | "attitude";

export type CharacterEventMannerProfile =
  | "general"
  | "routine"
  | "precise"
  | "physical"
  | "knowledge"
  | "craft"
  | "stealth"
  | "social"
  | "care"
  | "travel"
  | "conflict";

export type CharacterEventMannerDefinition = {
  key: CharacterEventMannerKey;
  dimension: CharacterEventMannerDimension;
  phrases: readonly string[];
  profileKeys: readonly CharacterEventMannerProfile[];
  minimumRelatedSkillLevel?: number;
  maximumRelatedSkillLevel?: number;
  requiredObjectRole?: CharacterEventObjectReference["eventRole"];
  requiredAnyObjectSemanticKeys?: readonly string[];
  requiresParticipant?: boolean;
  requiresNoParticipant?: boolean;
};

const manner = (
  key: CharacterEventMannerKey,
  dimension: CharacterEventMannerDimension,
  phrases: readonly string[],
  profileKeys: readonly CharacterEventMannerProfile[],
  constraints: Omit<CharacterEventMannerDefinition, "key" | "dimension" | "phrases" | "profileKeys"> = {},
): CharacterEventMannerDefinition => ({ key, dimension, phrases, profileKeys, ...constraints });

/**
 * 方式谓词保存可验证的执行调子，不保存完整句子。一个事件最多从不同维度取三个，
 * 并受动作档案、技能、工具和参与者约束，避免“使着力气读纸条”一类排列组合。
 */
export const CHARACTER_EVENT_MANNER_DEFINITIONS: readonly CharacterEventMannerDefinition[] = [
  manner("routine", "attitude", ["照常", "按往常的做法"], ["routine", "general"]),
  manner("careful", "care", ["仔细地", "小心地"], ["general", "precise", "knowledge", "craft", "care"]),
  manner("forceful", "method", ["使着力气", "用足了力气"], ["physical", "conflict"], { requiredAnyObjectSemanticKeys: ["object.heavy", "object.two_handed"] }),
  manner("hurried", "pace", ["匆忙", "赶着时间"], ["general", "physical", "travel", "conflict"]),
  manner("patient", "attitude", ["耐着性子", "不急不躁地"], ["precise", "knowledge", "craft", "care", "social"]),
  manner("discreet", "social", ["避着旁人", "没有声张地"], ["stealth", "social"]),
  manner("improvised", "strategy", ["临时换了办法", "就地想了个办法"], ["general", "physical", "craft", "travel", "conflict"]),
  manner("slowly", "pace", ["慢慢地", "放慢动作"], ["general", "precise", "care", "physical"]),
  manner("swiftly", "pace", ["很快地", "手脚利落地"], ["general", "physical", "travel", "conflict"]),
  manner("steadily", "pace", ["稳稳地", "保持着平稳的节奏"], ["general", "physical", "precise", "care"]),
  manner("intermittently", "pace", ["断断续续地", "停停做做地"], ["general", "routine", "craft", "knowledge"]),
  manner("repeatedly", "pace", ["反复几次", "来回试了几次"], ["precise", "knowledge", "craft", "care"]),
  manner("step_by_step", "pace", ["一步一步地", "按次序逐项"], ["precise", "knowledge", "craft", "care"]),
  manner("cautious", "care", ["谨慎地", "留着余地"], ["general", "precise", "stealth", "travel", "conflict", "care"]),
  manner("gently", "care", ["轻轻地", "尽量不弄出动静地"], ["stealth", "care"], { requiredAnyObjectSemanticKeys: ["object.lightweight", "object.paper", "object.textile", "object.wearable"] }),
  manner("meticulously", "care", ["细细地", "连小处也没有略过地"], ["precise", "knowledge", "craft"]),
  manner("methodically", "care", ["有条理地", "按着步骤地"], ["precise", "knowledge", "craft", "care", "routine"]),
  manner("after_checking", "strategy", ["核对过后再", "先确认妥当再"], ["precise", "knowledge", "craft", "care"]),
  manner("skilled", "competence", ["熟练地", "手法纯熟地"], ["physical", "precise", "knowledge", "craft", "care", "social", "conflict"], { minimumRelatedSkillLevel: 12 }),
  manner("practiced", "competence", ["颇有经验地", "照着熟悉的路数"], ["physical", "precise", "knowledge", "craft", "social", "travel", "conflict"], { minimumRelatedSkillLevel: 8 }),
  manner("awkward", "competence", ["有些笨拙地", "动作不太顺手地"], ["physical", "precise", "craft", "care"], { maximumRelatedSkillLevel: 5 }),
  manner("inexperienced", "competence", ["生疏地", "摸索着"], ["physical", "precise", "knowledge", "craft", "care", "social"], { maximumRelatedSkillLevel: 4 }),
  manner("by_memory", "competence", ["凭着记忆", "照记得的办法"], ["knowledge", "craft"]),
  manner("trial_and_error", "competence", ["边试边做", "试错了几次才"], ["precise", "knowledge", "craft"]),
  manner("bare_handed", "method", ["徒手", "没有借助工具地"], ["physical"]),
  manner("with_tool", "method", ["借助工具", "用手边的工具"], ["physical", "precise", "craft", "care"], { requiredObjectRole: "tool" }),
  manner("with_leverage", "method", ["借着支点", "借力"], ["physical", "craft"], { requiredAnyObjectSemanticKeys: ["object.heavy", "object.two_handed"] }),
  manner("with_both_hands", "method", ["用双手", "两手一起用力"], ["physical", "craft"], { requiredAnyObjectSemanticKeys: ["object.two_handed", "object.heavy"] }),
  manner("conserving_strength", "method", ["省着力气", "尽量少耗力地"], ["physical", "travel", "care"]),
  manner("straining", "method", ["颇为吃力地", "费了不少力气才"], ["physical", "conflict"], { requiredAnyObjectSemanticKeys: ["object.heavy", "object.two_handed"] }),
  manner("alone", "social", ["独自", "一个人"], ["general", "physical", "knowledge", "craft", "stealth", "care", "travel"], { requiresNoParticipant: true }),
  manner("together", "social", ["与人合力", "和身边的人一起"], ["physical", "craft", "care", "social", "conflict"], { requiresParticipant: true }),
  manner("under_guidance", "social", ["在别人指点下", "照着他人的指点"], ["knowledge", "craft", "care", "social"], { requiresParticipant: true }),
  manner("for_someone", "social", ["替别人", "受人所托"], ["general", "craft", "care", "social"], { requiresParticipant: true }),
  manner("openly", "social", ["当着众人", "没有避讳旁人地"], ["social", "conflict"]),
  manner("without_notice", "social", ["趁人不注意", "没让旁人察觉地"], ["stealth"]),
  manner("observing_first", "strategy", ["先观察了一阵再", "看准以后才"], ["precise", "knowledge", "stealth", "care", "travel", "conflict"]),
  manner("easiest_part_first", "strategy", ["从最容易的地方开始", "先处理容易下手的部分"], ["physical", "craft"]),
  manner("around_obstacle", "strategy", ["绕开碍事之处", "避开障碍"], ["travel", "conflict"]),
  manner("during_break", "strategy", ["趁着空当", "抽空"], ["routine", "general", "social"]),
  manner("keeping_distance", "strategy", ["保持着距离", "没有贸然靠近地"], ["stealth", "conflict"]),
  manner("taking_risk", "strategy", ["冒着风险", "明知有风险仍"], ["travel", "conflict"]),
  manner("quietly", "attitude", ["安静地", "没有弄出多少声响地"], ["stealth", "care"]),
  manner("precisely", "attitude", ["准确地", "分毫不差地"], ["precise", "knowledge", "craft"], { minimumRelatedSkillLevel: 10 }),
  manner("decisively", "attitude", ["果断地", "没有犹豫地"], ["general", "physical", "social", "travel", "conflict"]),
  manner("reluctantly", "attitude", ["不太情愿地", "犹豫了一阵才"], ["general", "social", "conflict"]),
  manner("persistently", "attitude", ["坚持着", "持续不断地"], ["general", "physical", "knowledge", "craft", "care", "travel"]),
  manner("calmly", "attitude", ["镇定地", "沉住气地"], ["general", "care", "social", "travel", "conflict"]),
] as const;

export const CHARACTER_EVENT_MANNER_BY_KEY = new Map(
  CHARACTER_EVENT_MANNER_DEFINITIONS.map((definition) => [definition.key, definition] as const),
);

export const CHARACTER_EVENT_ASPECT_PHRASES: Readonly<Record<CharacterEventAspectKey, string>> = {
  single_episode: "",
  first_attempt: "第一次",
  repeated_attempts: "反复",
  extended_period: "有一段时间常常",
  resumed_after_pause: "停过一阵后又",
  interrupted: "做到一半时仍",
  nearly_completed: "差一点就",
  habitual_period: "平日里常常",
  occasional_period: "偶尔",
  final_attempt: "最后一次",
  gradual_process: "一点点地",
  urgent_response: "临时",
};

export const CHARACTER_EVENT_CIRCUMSTANCE_PHRASES: Readonly<Record<CharacterEventCircumstanceKey, string>> = {
  during_work: "当时正值当班",
  while_traveling: "当时正在赶路",
  before_departure: "那时临近动身",
  after_arrival: "那时刚到不久",
  under_time_pressure: "当时时间很紧",
  with_limited_tools: "当时手边能用的东西不多",
  after_setback: "那是在先前受挫以后",
  during_shortage: "当时物资并不宽裕",
  by_request: "那是受人所托",
  unexpectedly: "事情来得很突然",
  in_private: "当时旁边没有别人",
  in_public: "当时有不少人在场",
};

export const CHARACTER_EVENT_MOTIVATION_PHRASES: Readonly<Record<CharacterEventMotivationKey, string>> = {
  finish_duty: "把分内的事做完",
  avoid_loss: "免去更大的损失",
  learn_more: "弄明白其中的情况",
  help_someone: "帮上别人的忙",
  prepare_travel: "接下来的路程作准备",
  protect_property: "护住手里的东西",
  earn_living: "挣得一份生计",
  keep_order: "让事情重新有条理",
  save_time: "少耽误些时间",
  stay_hidden: "不让事情被旁人察觉",
  follow_request: "完成别人的托付",
  recover_item: "找回失去的东西",
  maintain_equipment: "让常用物件继续派上用场",
  verify_doubt: "确认心里的疑问",
  seek_shelter: "避开眼前的危险",
  prevent_harm: "免得有人受伤",
  complete_exchange: "把这桩交换办妥",
  practice_skill: "把手上的本事练得更熟",
};

export const lifeStageAt = (birthAt: string, occurredAt: string): CharacterEventLifeStageKey => {
  const years = (new Date(occurredAt).getTime() - new Date(birthAt).getTime()) / 31_556_952_000;
  if (years < 12) return "childhood";
  if (years < 18) return "adolescence";
  if (years < 30) return "early_adulthood";
  if (years < 55) return "adulthood";
  return "later_adulthood";
};

const relatedSkillLevel = (
  relatedSkillKeys: readonly string[],
  skillLevels: readonly { skillKey: string; level: number }[],
) => {
  const levels = new Map(skillLevels.map((skill) => [skill.skillKey, skill.level]));
  return relatedSkillKeys.reduce((maximum, key) => Math.max(maximum, levels.get(key) ?? 0), 0);
};

export const selectCharacterEventPredicateSet = (input: {
  random: SeededRandom;
  birthAt: string;
  occurredAt: string;
  mannerProfiles: readonly CharacterEventMannerProfile[];
  maximumMannerCount: number;
  allowedMannerKeys: readonly CharacterEventMannerKey[];
  excludedMannerKeys: readonly CharacterEventMannerKey[];
  relatedSkillKeys: readonly string[];
  skillLevels: readonly { skillKey: string; level: number }[];
  objects: readonly CharacterEventObjectReference[];
  participants: readonly CharacterEventParticipantReference[];
  aspectKeys: readonly CharacterEventAspectKey[];
  circumstanceKeys: readonly CharacterEventCircumstanceKey[];
  motivationKeys: readonly CharacterEventMotivationKey[];
}): CharacterEventPredicateSet => {
  const profiles = new Set(input.mannerProfiles);
  const objectRoles = new Set(input.objects.map((object) => object.eventRole));
  const objectSemanticKeys = new Set(input.objects.flatMap((object) => object.semanticSignals.map((signal) => signal.key)));
  const skillLevel = relatedSkillLevel(input.relatedSkillKeys, input.skillLevels);
  const lifeStageKey = lifeStageAt(input.birthAt, input.occurredAt);
  const aspectKey = input.random.derive("aspect").pick(input.aspectKeys);
  const allowedMannerKeys = new Set(input.allowedMannerKeys);
  const excludedMannerKeys = new Set(input.excludedMannerKeys);
  const candidates = CHARACTER_EVENT_MANNER_DEFINITIONS.filter((definition) =>
    definition.profileKeys.some((profile) => profiles.has(profile))
    && (allowedMannerKeys.size === 0 || allowedMannerKeys.has(definition.key))
    && !excludedMannerKeys.has(definition.key)
    && (definition.minimumRelatedSkillLevel === undefined || skillLevel >= definition.minimumRelatedSkillLevel)
    && (definition.maximumRelatedSkillLevel === undefined || skillLevel <= definition.maximumRelatedSkillLevel)
    && (definition.requiredObjectRole === undefined || objectRoles.has(definition.requiredObjectRole))
    && (definition.requiredAnyObjectSemanticKeys === undefined
      || definition.requiredAnyObjectSemanticKeys.some((key) => objectSemanticKeys.has(key)))
    && (!definition.requiresParticipant || input.participants.length > 0)
    && (!definition.requiresNoParticipant || input.participants.length === 0)
    && (!["skilled", "practiced"].includes(definition.key)
      || !["childhood", "adolescence"].includes(lifeStageKey))
    && (!(aspectKey === "first_attempt") || !["repeatedly", "trial_and_error"].includes(definition.key))
    && (!(aspectKey === "repeated_attempts") || !["repeatedly", "intermittently", "persistently"].includes(definition.key))
    && (!(aspectKey === "gradual_process") || !["slowly", "swiftly", "hurried", "intermittently", "repeatedly", "step_by_step", "trial_and_error", "persistently"].includes(definition.key))
    && (!(aspectKey === "habitual_period") || definition.key !== "routine")
    && (!(aspectKey === "occasional_period") || !["routine", "intermittently"].includes(definition.key)));
  const mannerCount = input.maximumMannerCount === 0
    ? 0
    : Math.min(
      input.maximumMannerCount,
      candidates.length,
      input.random.derive("manner-count").integer(1, Math.min(3, input.maximumMannerCount)),
    );
  const selected: CharacterEventMannerDefinition[] = [];
  const remaining = [...candidates];
  while (selected.length < mannerCount && remaining.length > 0) {
    const distinctDimension = remaining.filter((candidate) =>
      selected.every((entry) => entry.dimension !== candidate.dimension));
    const pool = distinctDimension.length > 0 ? distinctDimension : remaining;
    const choice = input.random.derive(`manner-${selected.length}`).pick(pool);
    selected.push(choice);
    remaining.splice(remaining.indexOf(choice), 1);
  }
  return {
    lifeStageKey,
    aspectKey,
    mannerKeys: selected.map((definition) => definition.key),
    circumstanceKeys: input.circumstanceKeys.length > 0 && input.random.derive("circumstance-use").integer(0, 3) === 0
      ? [input.random.derive("circumstance").pick(input.circumstanceKeys)]
      : [],
    motivationKey: input.motivationKeys.length > 0 && input.random.derive("motivation-use").integer(0, 2) === 0
      ? input.random.derive("motivation").pick(input.motivationKeys)
      : null,
  };
};

export const renderCharacterEventManner = (
  key: CharacterEventMannerKey,
  variantSeed: number,
) => {
  const definition = CHARACTER_EVENT_MANNER_BY_KEY.get(key);
  if (!definition) return "";
  return definition.phrases[Math.abs(variantSeed) % definition.phrases.length] ?? definition.phrases[0] ?? "";
};
