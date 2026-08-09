import type {
  CharacterEventAspectKey,
  CharacterEventCircumstanceKey,
  CharacterEventMannerKey,
  CharacterEventMotivationKey,
  CharacterEventObjectReference,
  CharacterEventOutcomeKey,
  CharacterEventParticipantReference,
  CharacterEventSemanticSignal,
} from "../../../../../shared/contracts/characterEvent";
import type { GenerationDomainKey } from "../../../../../shared/contracts/characterGeneration";
import type { WorldEntityActionKey } from "../../../../../shared/contracts/worldEntity";
import type { CharacterEventMannerProfile } from "./characterEventPredicateCatalog";

export type CharacterEventObjectSlotDefinition = {
  role: CharacterEventObjectReference["eventRole"];
  requirement: "required" | "optional";
  referenceMode: "entity_instance" | "definition_kind";
  requiredAnySemanticKeys: readonly string[];
  requiredAllSemanticKeys: readonly string[];
  /** 命中任一语义即排除；用于把需要专属结果语义的物件挡在泛化动作之外。 */
  excludedAnySemanticKeys: readonly string[];
  requiredAnyAffordanceKeys: readonly WorldEntityActionKey[];
  /** 需要与前置角色属于同一种正式物件类型；用于“同类实物比对”，不靠中文名称猜测。 */
  sameTypeAsRole: CharacterEventObjectReference["eventRole"] | null;
  /** 当前角色是容器时，要求其正式容量足以容纳此前绑定的对象角色。 */
  containsRole: CharacterEventObjectReference["eventRole"] | null;
};

export type CharacterEventActionDefinition = {
  key: string;
  packKey: string;
  packVersion: number;
  categoryKey: string;
  recordKind: string;
  baseWeight: number;
  minimumAgeYears: number;
  generationMode: "automatic" | "authored_only";
  /** 同一实体能否重复出现这一动作；制作来源只能有一条。 */
  entityHistoryPolicy: "repeatable" | "single_origin";
  objectSlots: readonly CharacterEventObjectSlotDefinition[];
  participantRole: CharacterEventParticipantReference["role"] | null;
  requiredAnyPlaceSemanticKeys: readonly string[];
  domainSignals: readonly { key: GenerationDomainKey; weight: number }[];
  relatedSkillKeys: readonly string[];
  semanticSignals: readonly CharacterEventSemanticSignal[];
  mannerProfiles: readonly CharacterEventMannerProfile[];
  maximumMannerCount: number;
  allowedMannerKeys: readonly CharacterEventMannerKey[];
  excludedMannerKeys: readonly CharacterEventMannerKey[];
  aspectKeys: readonly CharacterEventAspectKey[];
  circumstanceKeys: readonly CharacterEventCircumstanceKey[];
  motivationKeys: readonly CharacterEventMotivationKey[];
  outcomeKeys: readonly CharacterEventOutcomeKey[];
  /** {target}/{container}/{content}/{participant} 等受控占位符由结构化渲染器替换。 */
  expressions: readonly string[];
  outcomePhrases: Readonly<Partial<Record<CharacterEventOutcomeKey, readonly string[]>>>;
};

export type CharacterEventActionPack = {
  key: string;
  version: number;
  actions: readonly CharacterEventActionDefinition[];
};

type ActionInput = Omit<CharacterEventActionDefinition, "packKey" | "packVersion">;

const CORE_PACK_KEY = "core.generic";
const CORE_PACK_VERSION = 4;
const DEFAULT_CIRCUMSTANCES: readonly CharacterEventCircumstanceKey[] = [
  "under_time_pressure", "with_limited_tools", "after_setback", "by_request", "unexpectedly",
];

const action = (definition: ActionInput): CharacterEventActionDefinition => ({
  ...definition,
  packKey: CORE_PACK_KEY,
  packVersion: CORE_PACK_VERSION,
});

const slot = (
  role: CharacterEventObjectReference["eventRole"],
  requiredAnySemanticKeys: readonly string[],
  options: Partial<Omit<CharacterEventObjectSlotDefinition, "role" | "requiredAnySemanticKeys">> = {},
): CharacterEventObjectSlotDefinition => ({
  role,
  requirement: options.requirement ?? "required",
  referenceMode: options.referenceMode ?? "entity_instance",
  requiredAnySemanticKeys,
  requiredAllSemanticKeys: options.requiredAllSemanticKeys ?? [],
  excludedAnySemanticKeys: options.excludedAnySemanticKeys ?? [],
  requiredAnyAffordanceKeys: options.requiredAnyAffordanceKeys ?? [],
  sameTypeAsRole: options.sameTypeAsRole ?? null,
  containsRole: options.containsRole ?? null,
});

const completed = (...phrases: string[]) => ({ completed: phrases } as const);

export const CHARACTER_EVENT_SAFE_OUTCOME_PHRASES: Readonly<Record<CharacterEventOutcomeKey, readonly string[]>> = {
  completed: ["最后完成了当时要做的事"],
  partially_completed: ["最后只完成了其中一部分"],
  improved: ["处理以后，原有问题减轻了一些"],
  restored: ["最后恢复到了能够继续使用的状态"],
  stabilized: ["最后让情况暂时稳定了下来"],
  cleaned: ["最后把能清掉的污迹处理干净了"],
  organized: ["最后把相关东西重新归置妥当了"],
  opened: ["最后顺利打开了"],
  closed: ["最后妥帖合上了"],
  stored: ["最后把东西稳妥收好了"],
  retrieved: ["最后把要取的东西拿了出来"],
  recovered: ["后来又把失去的东西找了回来"],
  moved: ["最后移到了预定的位置"],
  delivered: ["最后送到了约定的地方"],
  acquired: ["最后取得了当时需要的东西"],
  returned: ["最后把东西交还了回去"],
  damaged: ["但过程中留下了新的损坏"],
  prevented_loss: ["及时处置以后，免去了更大的损失"],
  learned: ["也因此弄明白了一些原先不知道的事"],
  verified: ["最后确认了其中能够查证的部分"],
  discovered: ["过程中发现了一处先前没有留意的情况"],
  exchanged: ["最后完成了那次交换"],
  concealed: ["最后没有让它继续留在明面上"],
  protected: ["最后护住了当时需要保护的对象"],
  rescued: ["最后让需要救助的人脱离了眼前的危险"],
  lost: ["但最后失去了当时要保住的东西"],
  failed: ["但那一次最终没有做成"],
  abandoned: ["但这件事最终没有继续做完"],
  interrupted: ["事情做到一半时被迫停了下来"],
  refused: ["但对方没有答应"],
  escaped: ["后来及时从危险中脱了身"],
};

const placeAction = (input: {
  key: string;
  categoryKey?: string;
  recordKind: string;
  expressions: readonly string[];
  completion: readonly string[];
  skills?: readonly string[];
  domains?: readonly { key: GenerationDomainKey; weight: number }[];
  profiles?: readonly CharacterEventMannerProfile[];
  placeSignals?: readonly string[];
  outcomes?: ActionInput["outcomeKeys"];
  outcomePhrases?: ActionInput["outcomePhrases"];
  motivations?: readonly CharacterEventMotivationKey[];
  circumstances?: readonly CharacterEventCircumstanceKey[];
  aspects?: readonly CharacterEventAspectKey[];
  baseWeight?: number;
  minimumAgeYears?: number;
  generationMode?: ActionInput["generationMode"];
  entityHistoryPolicy?: ActionInput["entityHistoryPolicy"];
  maximumMannerCount?: number;
  allowedMannerKeys?: readonly CharacterEventMannerKey[];
  excludedMannerKeys?: readonly CharacterEventMannerKey[];
}): CharacterEventActionDefinition => action({
  key: input.key,
  categoryKey: input.categoryKey ?? input.key.split(".")[0]!,
  recordKind: input.recordKind,
  baseWeight: input.baseWeight ?? 4,
  minimumAgeYears: input.minimumAgeYears ?? (["work", "care", "knowledge"].includes(input.categoryKey ?? "") ? 14 : 8),
  generationMode: input.generationMode ?? "automatic",
  entityHistoryPolicy: input.entityHistoryPolicy ?? "repeatable",
  objectSlots: [],
  participantRole: null,
  requiredAnyPlaceSemanticKeys: input.placeSignals ?? [],
  domainSignals: input.domains ?? [],
  relatedSkillKeys: input.skills ?? [],
  semanticSignals: [{ key: `activity.${input.key.replaceAll(".", "_")}`, weight: 1 }],
  mannerProfiles: input.profiles ?? ["general", "routine"],
  maximumMannerCount: input.maximumMannerCount ?? 2,
  allowedMannerKeys: input.allowedMannerKeys ?? [],
  excludedMannerKeys: input.excludedMannerKeys ?? [],
  aspectKeys: input.aspects ?? ["single_episode", "extended_period", "habitual_period", "occasional_period"],
  circumstanceKeys: input.circumstances ?? DEFAULT_CIRCUMSTANCES,
  motivationKeys: input.motivations ?? ["finish_duty", "save_time"],
  outcomeKeys: input.outcomes ?? ["completed"],
  expressions: input.expressions,
  outcomePhrases: {
    ...CHARACTER_EVENT_SAFE_OUTCOME_PHRASES,
    ...completed(...input.completion),
    abandoned: ["但这件事最终没有做完"],
    interrupted: ["后来因为别的事情停了下来"],
    ...input.outcomePhrases,
  },
});

const objectAction = (input: {
  key: string;
  recordKind: string;
  expressions: readonly string[];
  completion: readonly string[];
  slots: readonly CharacterEventObjectSlotDefinition[];
  skills?: readonly string[];
  domains?: readonly { key: GenerationDomainKey; weight: number }[];
  profiles?: readonly CharacterEventMannerProfile[];
  outcomes?: ActionInput["outcomeKeys"];
  outcomePhrases?: ActionInput["outcomePhrases"];
  motivations?: readonly CharacterEventMotivationKey[];
  circumstances?: readonly CharacterEventCircumstanceKey[];
  aspects?: readonly CharacterEventAspectKey[];
  baseWeight?: number;
  minimumAgeYears?: number;
  generationMode?: ActionInput["generationMode"];
  participantRole?: CharacterEventParticipantReference["role"];
  entityHistoryPolicy?: ActionInput["entityHistoryPolicy"];
  maximumMannerCount?: number;
  allowedMannerKeys?: readonly CharacterEventMannerKey[];
  excludedMannerKeys?: readonly CharacterEventMannerKey[];
}): CharacterEventActionDefinition => action({
  key: input.key,
  categoryKey: input.key.split(".")[0]!,
  recordKind: input.recordKind,
  baseWeight: input.baseWeight ?? 5,
  minimumAgeYears: input.minimumAgeYears ?? 10,
  // 只要动作要求另一名具体人物，就不能由单人物随机生成器凭空补出关系。
  generationMode: input.participantRole ? "authored_only" : (input.generationMode ?? "automatic"),
  entityHistoryPolicy: input.entityHistoryPolicy ?? "repeatable",
  objectSlots: input.slots,
  participantRole: input.participantRole ?? null,
  requiredAnyPlaceSemanticKeys: [],
  domainSignals: input.domains ?? [],
  relatedSkillKeys: input.skills ?? [],
  semanticSignals: [{ key: `activity.${input.key.replaceAll(".", "_")}`, weight: 1 }],
  mannerProfiles: input.profiles ?? ["general", "precise"],
  maximumMannerCount: input.maximumMannerCount ?? 2,
  allowedMannerKeys: input.allowedMannerKeys ?? [],
  excludedMannerKeys: input.excludedMannerKeys ?? [],
  aspectKeys: input.aspects ?? ["single_episode", "first_attempt", "repeated_attempts", "gradual_process"],
  circumstanceKeys: input.circumstances ?? DEFAULT_CIRCUMSTANCES,
  motivationKeys: input.motivations ?? ["finish_duty", "maintain_equipment", "save_time"],
  outcomeKeys: input.outcomes ?? ["completed", "failed"],
  expressions: input.expressions,
  outcomePhrases: {
    ...CHARACTER_EVENT_SAFE_OUTCOME_PHRASES,
    ...completed(...input.completion),
    abandoned: ["但最后还是放下了这件事"],
    interrupted: ["做到一半时被别的事情打断了"],
    ...input.outcomePhrases,
  },
});

const participantAction = (input: {
  key: string;
  role: CharacterEventParticipantReference["role"];
  recordKind: string;
  expressions: readonly string[];
  completion: readonly string[];
  skills?: readonly string[];
  domains?: readonly { key: GenerationDomainKey; weight: number }[];
  profiles?: readonly CharacterEventMannerProfile[];
  outcomes?: ActionInput["outcomeKeys"];
  outcomePhrases?: ActionInput["outcomePhrases"];
  motivations?: readonly CharacterEventMotivationKey[];
  minimumAgeYears?: number;
  aspects?: readonly CharacterEventAspectKey[];
  maximumMannerCount?: number;
  allowedMannerKeys?: readonly CharacterEventMannerKey[];
  excludedMannerKeys?: readonly CharacterEventMannerKey[];
}): CharacterEventActionDefinition => action({
  key: input.key,
  categoryKey: input.key.split(".")[0]!,
  recordKind: input.recordKind,
  baseWeight: 2,
  minimumAgeYears: input.minimumAgeYears ?? 14,
  // 跨人物事实必须由真实共同事件或作者入口提交；随机人物经历不得单边捏造关系。
  generationMode: "authored_only",
  entityHistoryPolicy: "repeatable",
  objectSlots: [],
  participantRole: input.role,
  requiredAnyPlaceSemanticKeys: [],
  domainSignals: input.domains ?? [],
  relatedSkillKeys: input.skills ?? [],
  semanticSignals: [{ key: `activity.${input.key.replaceAll(".", "_")}`, weight: 1 }],
  mannerProfiles: input.profiles ?? ["social", "general"],
  maximumMannerCount: input.maximumMannerCount ?? 2,
  allowedMannerKeys: input.allowedMannerKeys ?? [],
  excludedMannerKeys: input.excludedMannerKeys ?? [],
  aspectKeys: input.aspects ?? ["single_episode", "first_attempt", "repeated_attempts"],
  circumstanceKeys: ["by_request", "unexpectedly", "in_private", "in_public", "after_setback"],
  motivationKeys: input.motivations ?? ["help_someone", "follow_request", "prevent_harm"],
  outcomeKeys: input.outcomes ?? ["completed", "refused", "abandoned", "interrupted"],
  expressions: input.expressions,
  outcomePhrases: {
    ...CHARACTER_EVENT_SAFE_OUTCOME_PHRASES,
    ...completed(...input.completion),
    refused: ["但对方没有答应"],
    abandoned: ["但两人最后没有继续下去"],
    interrupted: ["这件事中途被打断了"],
    ...input.outcomePhrases,
  },
});

const ANY_OBJECT = ["object.item", "object.furniture", "object.world_object"] as const;
const MOVABLE = ["object.movable"] as const;
const CONTAINER = ["object.container", "object.storage"] as const;
const OPENABLE = ["object.openable"] as const;
const READABLE = ["object.readable"] as const;
const WEARABLE = ["object.wearable"] as const;
const PAPER_OR_TEXTILE = ["object.paper", "object.clothing"] as const;
const REPAIRABLE = ["object.furniture", "object.mechanism", "object.container", "object.wearable", "object.tool"] as const;

/**
 * 通用包只登记跨时代可成立的语义动作。共 106 个动作根，覆盖当前 58 项受控技能；当前地图只会启用满足地点、
 * 物件能力和参与者真值的子集。世界/职业专属动作继续由独立 pack 追加。
 */
export const CORE_CHARACTER_EVENT_ACTIONS: readonly CharacterEventActionDefinition[] = [
  // 地点、移动与值守（12）
  placeAction({ key: "place.arrive", recordKind: "到访记录", expressions: ["到访过", "落过脚"], completion: ["后来顺利到了要去的地方"], skills: ["walking", "navigation"], profiles: ["travel", "general"], motivations: ["prepare_travel", "finish_duty"], aspects: ["single_episode"], maximumMannerCount: 1, allowedMannerKeys: ["hurried", "slowly", "swiftly", "steadily", "cautious", "practiced", "alone", "taking_risk", "calmly", "decisively"] }),
  placeAction({ key: "place.leave", recordKind: "离开记录", expressions: ["动身离开过", "由此继续赶路"], completion: ["后来按原定方向离开了"], skills: ["walking", "navigation"], profiles: ["travel", "general"], motivations: ["prepare_travel", "save_time"], aspects: ["single_episode"], maximumMannerCount: 1, allowedMannerKeys: ["hurried", "slowly", "swiftly", "steadily", "cautious", "practiced", "alone", "taking_risk", "calmly", "decisively"] }),
  placeAction({ key: "place.pass_through", recordKind: "途经记录", expressions: ["经过", "短暂停过脚"], completion: ["最后没有在这里久留"], skills: ["walking", "navigation"], profiles: ["travel", "general"], outcomes: ["completed", "interrupted"], outcomePhrases: { interrupted: ["途中临时改了方向，没有沿原路继续走"] }, aspects: ["single_episode"], maximumMannerCount: 1, allowedMannerKeys: ["hurried", "slowly", "swiftly", "steadily", "cautious", "practiced", "alone", "taking_risk", "calmly", "decisively"] }),
  placeAction({ key: "place.stay", recordKind: "停留记录", expressions: ["停留过", "住过一阵"], completion: ["那段停留后来平稳结束了"], profiles: ["routine", "general"], maximumMannerCount: 0 }),
  placeAction({ key: "place.wait", recordKind: "等候记录", expressions: ["等候过", "守着等过一阵"], completion: ["后来终于等到了继续行动的时机"], profiles: ["routine", "general", "social"], motivations: ["finish_duty", "follow_request"], maximumMannerCount: 1, allowedMannerKeys: ["patient", "discreet", "slowly", "steadily", "cautious", "alone", "during_break", "quietly", "reluctantly", "persistently", "calmly"] }),
  placeAction({ key: "place.rest", recordKind: "歇息记录", expressions: ["歇息过", "缓过一阵"], completion: ["休息过后便恢复了行动"], skills: ["survival"], profiles: ["routine"], motivations: ["prepare_travel", "prevent_harm"], outcomes: ["completed", "abandoned"], outcomePhrases: { abandoned: ["但周围不适合久留，很快便重新动身了"] }, maximumMannerCount: 0 }),
  placeAction({ key: "place.sleep", recordKind: "住宿记录", expressions: ["睡过一晚", "借宿过一夜"], completion: ["那一夜平安过去了"], skills: ["survival"], profiles: ["routine"], motivations: ["seek_shelter", "prepare_travel"], outcomes: ["completed", "protected", "abandoned"], outcomePhrases: { protected: ["那处落脚地让其安稳避过了一夜"], abandoned: ["但环境不适合过夜，最后没有留下"] }, aspects: ["single_episode"], maximumMannerCount: 0 }),
  placeAction({ key: "place.take_shelter", recordKind: "避险记录", expressions: ["避过险", "躲避过一阵"], completion: ["后来躲过了最危险的时候"], skills: ["survival", "navigation"], profiles: ["travel", "care", "stealth"], outcomes: ["protected", "escaped", "abandoned"], outcomePhrases: { protected: ["这处地方替其挡下了危险"], escaped: ["后来从危险中脱了身"], abandoned: ["但这里很快也不能继续停留了"] }, motivations: ["seek_shelter", "prevent_harm"], aspects: ["single_episode", "urgent_response"], maximumMannerCount: 1, allowedMannerKeys: ["hurried", "swiftly", "cautious", "discreet", "alone", "observing_first", "taking_risk", "quietly", "calmly", "decisively"] }),
  placeAction({ key: "place.keep_watch", recordKind: "值守记录", expressions: ["值守过一阵", "看守过一段时间"], completion: ["值守结束时没有漏下该看的动静"], skills: ["observation", "guarding"], domains: [{ key: "social.military", weight: 0.5 }], profiles: ["routine", "precise", "conflict"], motivations: ["protect_property", "finish_duty"], minimumAgeYears: 14, maximumMannerCount: 1, allowedMannerKeys: ["routine", "careful", "patient", "steadily", "cautious", "methodically", "after_checking", "skilled", "practiced", "alone", "observing_first", "quietly", "calmly"] }),
  placeAction({ key: "place.work_shift", recordKind: "当班记录", expressions: ["当过一班差", "做完过一轮差事"], completion: ["最后顺利交了班"], skills: ["administration"], domains: [{ key: "social.formal_work", weight: 0.75 }], profiles: ["routine", "general"], outcomes: ["completed", "prevented_loss", "abandoned"], outcomePhrases: { prevented_loss: ["当班期间及时处理了一处隐患"], abandoned: ["但那一班差没能完整做完"] }, motivations: ["finish_duty", "earn_living"], minimumAgeYears: 16 }),
  placeAction({ key: "place.inspect", recordKind: "巡查记录", expressions: ["巡看过", "查看过一遍"], completion: ["最后把该看的地方都看过了"], skills: ["observation", "searching"], profiles: ["precise", "knowledge", "routine"], outcomes: ["completed", "discovered", "verified", "abandoned"], outcomePhrases: { discovered: ["巡看时发现了一处先前没有留意的情况"], verified: ["最后确认这里没有遗漏明显的问题"], abandoned: ["但还没看完便离开了"] }, motivations: ["verify_doubt", "keep_order"], aspects: ["single_episode"] }),
  placeAction({ key: "place.navigate", recordKind: "寻路记录", expressions: ["辨过方向", "找过路"], completion: ["后来辨清了继续前行的方向"], skills: ["navigation"], profiles: ["travel", "knowledge"], outcomes: ["completed", "learned", "lost", "abandoned"], outcomePhrases: { learned: ["也因此记住了附近的走向"], lost: ["但那一次反而走错了方向"], abandoned: ["最后没有继续沿那条路走"] }, motivations: ["prepare_travel", "learn_more"], aspects: ["single_episode", "repeated_attempts"] }),
  placeAction({ key: "place.clean_area", recordKind: "清扫记录", expressions: ["清扫过", "收拾过环境"], completion: ["最后把能清理的地方都收拾了一遍"], skills: ["caregiving"], profiles: ["routine", "care", "physical"], outcomes: ["cleaned", "partially_completed", "abandoned"], outcomePhrases: { cleaned: ["最后把能清理的地方都收拾了一遍"], partially_completed: ["虽然没有彻底清完，最碍事的杂乱已经少了许多"], abandoned: ["但只清理了一部分便停下了"] }, motivations: ["keep_order", "finish_duty"] }),
  placeAction({ key: "place.organize_area", recordKind: "整顿记录", expressions: ["重新归置过陈设", "整理过周围的东西"], completion: ["最后让这里比先前更有条理"], skills: ["administration", "fine_handling"], profiles: ["routine", "precise"], outcomes: ["organized", "discovered", "abandoned"], outcomePhrases: { organized: ["最后让这里比先前更有条理"], discovered: ["整理时还发现了一处原先被遮住的东西"], abandoned: ["但还没有完全归置妥当便停手了"] }, motivations: ["keep_order", "recover_item"] }),
  placeAction({ key: "place.explore", recordKind: "探查记录", expressions: ["探查过", "四处走看过"], completion: ["最后弄清了这里大致的布局"], skills: ["observation", "navigation", "searching"], profiles: ["travel", "knowledge", "precise"], outcomes: ["learned", "discovered", "lost", "abandoned"], outcomePhrases: { learned: ["最后弄清了这里大致的布局"], discovered: ["走看时发现了一处先前没有留意的角落"], lost: ["但那一次一度辨不清返回的方向"], abandoned: ["还没有全部看完便离开了"] }, motivations: ["learn_more", "verify_doubt"], aspects: ["single_episode", "repeated_attempts"] }),

  // 物件操作（24）
  objectAction({ key: "object.inspect", recordKind: "查验记录", expressions: ["查看过{target}", "凑近看过{target}"], completion: ["最后看清了它表面能看出的情况"], slots: [slot("target", ANY_OBJECT)], skills: ["observation"], profiles: ["precise", "knowledge"], outcomes: ["completed", "learned", "verified", "abandoned"], outcomePhrases: { learned: ["也因此知道了它的一些特征"], verified: ["最后确认它与先前所想大致相符"], abandoned: ["但还没看清便停了下来"] }, motivations: ["learn_more", "verify_doubt"] }),
  objectAction({ key: "object.pick_up", recordKind: "拿取记录", expressions: ["拿起过{target}", "把{target}从原处拿起来"], completion: ["后来把它稳稳拿在了手里"], slots: [slot("target", MOVABLE, { requiredAnyAffordanceKeys: ["pick_up"] })], skills: ["lifting", "fine_handling"], profiles: ["physical", "precise"], outcomes: ["completed"] }),
  objectAction({ key: "object.put_down", recordKind: "放置记录", expressions: ["放下过{target}", "把{target}安置回去"], completion: ["最后把它安稳放下了"], slots: [slot("target", MOVABLE, { requiredAnyAffordanceKeys: ["put_down"] })], skills: ["lifting", "fine_handling"], profiles: ["physical", "precise"], outcomes: ["completed"] }),
  objectAction({ key: "object.carry", recordKind: "携带记录", expressions: ["携带过{target}", "带着{target}走过一段"], completion: ["最后把它完整带到了要去的地方"], slots: [slot("target", MOVABLE, { requiredAllSemanticKeys: ["object.lightweight"] })], skills: ["lifting", "walking"], profiles: ["physical", "travel"], outcomes: ["completed", "delivered", "damaged", "abandoned"], outcomePhrases: { delivered: ["后来把它交到了该去的地方"], damaged: ["但它在携带途中受了损"], abandoned: ["最后没能把它带完全程"] }, motivations: ["finish_duty", "prepare_travel", "help_someone"] }),
  objectAction({ key: "object.move", recordKind: "搬运记录", expressions: ["搬动过{target}", "给{target}换过位置"], completion: ["最后把它安稳移到了别处"], slots: [slot("target", MOVABLE, { requiredAnyAffordanceKeys: ["move_object_to"] })], skills: ["lifting"], domains: [{ key: "activity.manual_labor", weight: 1 }], profiles: ["physical", "precise"], outcomes: ["moved", "damaged", "prevented_loss", "abandoned"], outcomePhrases: { moved: ["最后把它安稳移到了别处"], damaged: ["但它在搬动中受了损"], prevented_loss: ["及时挪开以后，免去了更大的损失"], abandoned: ["但最终没能把它移到预定的位置"] }, motivations: ["keep_order", "avoid_loss", "finish_duty"] }),
  objectAction({ key: "object.drag", recordKind: "拖曳记录", expressions: ["拖动过{target}", "把{target}沿地面拖过一段"], completion: ["最后把它拖到了合适的位置"], slots: [slot("target", MOVABLE, { requiredAnyAffordanceKeys: ["move_object_to"] })], skills: ["lifting"], profiles: ["physical"], outcomes: ["moved", "damaged", "abandoned"], outcomePhrases: { moved: ["最后把它拖到了合适的位置"], damaged: ["拖动时在它表面留下了损伤"], abandoned: ["但力气不济，只能中途停下"] } }),
  objectAction({ key: "object.open", recordKind: "开启记录", expressions: ["试着打开过{target}", "尝试把{target}打开"], completion: ["最后把它顺利打开了"], slots: [slot("target", OPENABLE, { requiredAnyAffordanceKeys: ["open_entity"] })], skills: ["fine_handling", "mechanisms"], profiles: ["precise", "general"], outcomes: ["opened", "discovered", "failed"], outcomePhrases: { opened: ["最后把它顺利打开了"], discovered: ["打开后看见了先前被遮住的部分"], failed: ["但试过以后仍没能打开"] }, motivations: ["learn_more", "verify_doubt", "finish_duty"] }),
  objectAction({ key: "object.close", recordKind: "闭合记录", expressions: ["试着合上过{target}", "尝试把{target}关好"], completion: ["最后把它妥帖合上了"], slots: [slot("target", OPENABLE, { requiredAnyAffordanceKeys: ["close_entity"] })], skills: ["fine_handling"], profiles: ["precise", "routine"], outcomes: ["closed", "protected", "failed"], outcomePhrases: { closed: ["最后把它妥帖合上了"], protected: ["合上以后，里面的东西不再直接暴露在外"], failed: ["但闭合处仍旧没有合严"] }, motivations: ["protect_property", "keep_order"] }),
  objectAction({ key: "object.search", recordKind: "搜寻记录", expressions: ["翻查过{target}", "把{target}内外查过一遍"], completion: ["最后把能查的地方都查完了"], slots: [slot("target", CONTAINER, { requiredAnyAffordanceKeys: ["search_container"] })], skills: ["searching", "investigation", "observation"], profiles: ["precise", "knowledge", "stealth"], outcomes: ["completed", "discovered", "learned", "failed"], outcomePhrases: { discovered: ["后来从中发现了先前没有看见的东西"], learned: ["也因此弄清了里面大致放过什么"], failed: ["但那一次没有找到要找的东西"] }, motivations: ["recover_item", "learn_more", "verify_doubt"], excludedMannerKeys: ["keeping_distance", "around_obstacle", "taking_risk", "openly"] }),
  objectAction({ key: "object.clean", recordKind: "清理记录", expressions: ["清理过{target}", "把{target}收拾干净过"], completion: ["最后把能清掉的污迹都处理了"], slots: [slot("target", ANY_OBJECT)], skills: ["caregiving", "fine_handling"], profiles: ["routine", "precise", "care"], outcomes: ["cleaned", "partially_completed", "abandoned"], outcomePhrases: { cleaned: ["最后把它收拾得干净了不少"], partially_completed: ["表面虽然仍有旧痕，能清掉的污迹已经少了许多"], abandoned: ["但清理到一半便停了下来"] }, motivations: ["keep_order", "maintain_equipment"] }),
  objectAction({ key: "object.organize", recordKind: "整理记录", expressions: ["整理过{target}", "把{target}重新归置过"], completion: ["最后把其中的东西归置得更有条理"], slots: [slot("target", ["object.storage"])], skills: ["administration", "fine_handling"], profiles: ["routine", "precise", "knowledge"], outcomes: ["organized", "discovered", "abandoned"], outcomePhrases: { organized: ["最后把其中的东西归置得更有条理"], discovered: ["整理时还翻出了原先没留意的东西"], abandoned: ["但还没理清全部内容便停手了"] }, motivations: ["keep_order", "recover_item"] }),
  objectAction({ key: "object.fold", recordKind: "折叠记录", expressions: ["折起过{target}", "把{target}折好过"], completion: ["最后把它折得齐整了"], slots: [slot("target", PAPER_OR_TEXTILE, { requiredAnyAffordanceKeys: ["close_entity"] })], skills: ["fine_handling", "tailoring"], profiles: ["precise", "routine"], outcomes: ["closed", "completed", "damaged"], outcomePhrases: { closed: ["最后把它折得齐整了"], completed: ["最后把它折得齐整了"], damaged: ["但折叠时留下了一道不该有的折损"] } }),
  objectAction({ key: "object.unfold", recordKind: "展开记录", expressions: ["展开过{target}", "把{target}摊开看过"], completion: ["最后把它完整展开了"], slots: [slot("target", PAPER_OR_TEXTILE, { requiredAnyAffordanceKeys: ["open_entity"] })], skills: ["fine_handling"], profiles: ["precise", "knowledge"], outcomes: ["opened", "learned", "damaged"], outcomePhrases: { opened: ["最后把它完整展开了"], learned: ["展开后看清了原先遮住的部分"], damaged: ["但展开时不慎扯坏了一处"] }, motivations: ["learn_more", "verify_doubt"] }),
  objectAction({ key: "object.wear", recordKind: "穿戴记录", expressions: ["试着穿戴过{garment}", "尝试穿戴{garment}"], completion: ["后来把它穿戴妥当了"], slots: [slot("garment", WEARABLE, { requiredAnyAffordanceKeys: ["equip_item"] })], skills: ["fine_handling"], profiles: ["routine", "precise"], outcomes: ["completed", "protected", "failed"], outcomePhrases: { completed: ["后来把它穿戴妥当了"], protected: ["穿戴以后，身上多了一层遮护"], failed: ["但尺寸或系带并不合适，最后没有穿戴妥当"] }, motivations: ["prepare_travel", "protect_property"] }),
  objectAction({ key: "object.remove", recordKind: "卸除记录", expressions: ["脱下过{garment}", "把{garment}从身上取下"], completion: ["最后把它妥帖取了下来"], slots: [slot("garment", WEARABLE, { requiredAnyAffordanceKeys: ["unequip_item"] })], skills: ["fine_handling"], profiles: ["routine", "precise"], outcomes: ["completed"] }),
  objectAction({ key: "object.pack", recordKind: "装包记录", expressions: ["往{container}里装过东西", "收拾过{container}"], completion: ["最后把要带的东西装妥了"], slots: [slot("container", CONTAINER, { requiredAnyAffordanceKeys: ["stow_item"] })], skills: ["administration", "fine_handling"], profiles: ["routine", "precise", "travel"], outcomes: ["stored", "organized", "abandoned"], outcomePhrases: { stored: ["最后把要带的东西装妥了"], organized: ["收拾之后，里面的东西更容易取用了"], abandoned: ["但还没收拾完便停了下来"] }, motivations: ["prepare_travel", "keep_order"] }),
  objectAction({ key: "object.unpack", recordKind: "取用记录", expressions: ["清出过{container}", "把{container}里的东西取出来整理过"], completion: ["最后把需要取出的东西都拿了出来"], slots: [slot("container", CONTAINER, { requiredAnyAffordanceKeys: ["take_out_item"] })], skills: ["fine_handling", "administration"], profiles: ["routine", "precise"], outcomes: ["retrieved", "organized", "discovered"], outcomePhrases: { retrieved: ["最后把需要取出的东西都拿了出来"], organized: ["取用之后，又把余下的东西重新理好"], discovered: ["清理时发现了一件遗忘在里面的东西"] }, motivations: ["recover_item", "keep_order"] }),
  objectAction({ key: "object.store", recordKind: "收存记录", expressions: ["试着把{content}收进{container}", "尝试将{content}放入{container}"], completion: ["最后把它稳妥收好了"], slots: [slot("content", MOVABLE), slot("container", ["object.storage"], { containsRole: "content" })], skills: ["fine_handling", "administration"], profiles: ["routine", "precise"], outcomes: ["stored", "concealed", "abandoned"], outcomePhrases: { stored: ["最后把它稳妥收好了"], concealed: ["收好以后，它便不再直接露在外面"], abandoned: ["但最后没有把它留在那个容器里"] }, motivations: ["keep_order", "protect_property", "stay_hidden"] }),
  objectAction({ key: "object.retrieve", recordKind: "取出记录", expressions: ["试着从{container}里取出{content}", "尝试把{content}从{container}里拿出来"], completion: ["最后顺利把它取了出来"], slots: [slot("content", MOVABLE), slot("container", ["object.storage"], { containsRole: "content" })], skills: ["fine_handling", "searching"], profiles: ["precise", "knowledge"], outcomes: ["retrieved", "discovered", "failed"], outcomePhrases: { retrieved: ["最后顺利把它取了出来"], discovered: ["取用时还发现了容器里别的东西"], failed: ["但翻找以后仍没能把它找出来"] }, motivations: ["recover_item", "learn_more"] }),
  objectAction({ key: "object.conceal", recordKind: "藏匿记录", expressions: ["试着把{content}藏进{container}", "尝试将{content}藏在{container}里"], completion: ["最后把它藏妥了"], slots: [slot("content", MOVABLE), slot("container", ["object.storage"], { containsRole: "content" })], skills: ["stealth", "deception", "fine_handling"], profiles: ["stealth", "precise"], outcomes: ["concealed", "failed", "abandoned"], outcomePhrases: { concealed: ["最后把它藏妥了，没有留在明面上"], failed: ["但选的位置并不隐蔽，很容易被人看出来"], abandoned: ["最后又把它从藏处取走了"] }, motivations: ["stay_hidden", "protect_property"] }),
  objectAction({ key: "object.mark", recordKind: "标记记录", expressions: ["在{target}上做过标记", "给{target}留下过记号"], completion: ["最后留下了能够再次辨认的记号"], slots: [slot("target", ANY_OBJECT)], skills: ["literacy", "fine_handling"], profiles: ["precise", "knowledge"], outcomes: ["completed", "damaged", "abandoned"], outcomePhrases: { completed: ["最后留下了能够再次辨认的记号"], damaged: ["但标记时也弄伤了它的表面"], abandoned: ["最后没有把记号完整留下"] }, motivations: ["keep_order", "verify_doubt"] }),
  objectAction({ key: "object.measure", recordKind: "测量记录", expressions: ["量过{target}", "给{target}测过尺寸"], completion: ["最后记下了量得的结果"], slots: [slot("target", ANY_OBJECT)], skills: ["numeracy", "fine_handling"], profiles: ["precise", "knowledge"], outcomes: ["completed", "verified", "failed"], outcomePhrases: { completed: ["最后记下了量得的结果"], verified: ["测量结果确认了先前的估计"], failed: ["但当时的工具不足以量准"] }, motivations: ["verify_doubt", "practice_skill"] }),
  objectAction({ key: "object.compare", recordKind: "比对记录", expressions: ["把{evidence}和{target}比对过", "拿{evidence}与{target}作过比较"], completion: ["最后看出了两者相同和不同的地方"], slots: [slot("evidence", ANY_OBJECT), slot("target", ANY_OBJECT, { sameTypeAsRole: "evidence" })], skills: ["observation", "investigation", "numeracy"], profiles: ["precise", "knowledge"], outcomes: ["verified", "learned", "failed"], outcomePhrases: { verified: ["最后确认了两者之间的对应关系"], learned: ["比对以后发现了先前没有注意到的差别"], failed: ["但现有线索不足以得出结论"] }, motivations: ["verify_doubt", "learn_more"] }),
  objectAction({ key: "object.protect", recordKind: "保管记录", expressions: ["保管过{possession}", "看护过{possession}"], completion: ["最后把它完整保留下来"], slots: [slot("possession", ANY_OBJECT)], skills: ["guarding", "administration"], profiles: ["routine", "care", "conflict"], outcomes: ["protected", "prevented_loss", "lost"], outcomePhrases: { protected: ["最后把它完整保留下来"], prevented_loss: ["及时处置以后，它没有受到更大的损失"], lost: ["但那一次最终没能继续保住它"] }, motivations: ["protect_property", "finish_duty"], maximumMannerCount: 1, allowedMannerKeys: ["routine", "careful", "hurried", "patient", "discreet", "slowly", "swiftly", "steadily", "cautious", "methodically", "after_checking", "skilled", "practiced", "alone", "observing_first", "quietly", "decisively", "persistently", "calmly"] }),

  // 制作、维护与信息（18）
  objectAction({ key: "object.repair", recordKind: "修缮记录", expressions: ["修理过{target}", "给{target}做过修缮"], completion: ["最后让它恢复了原有用途"], slots: [slot("target", REPAIRABLE, { excludedAnySemanticKeys: ["object.textile", "object.clothing", "object.wearable"] }), slot("tool", ["object.tool"], { requirement: "optional" })], skills: ["repair", "mechanisms", "fine_handling"], domains: [{ key: "activity.manual_labor", weight: 0.75 }, { key: "activity.precision_work", weight: 0.75 }], profiles: ["craft", "precise"], outcomes: ["restored", "improved", "partially_completed", "damaged", "abandoned"], outcomePhrases: { restored: ["最后让它恢复了原有用途"], improved: ["修过以后，原先的故障减轻了"], partially_completed: ["虽然没有彻底修好，最碍事的问题已经减轻了"], damaged: ["但处理失误，又给它添了一处损坏"], abandoned: ["但查过问题以后，最终没有继续修下去"] }, motivations: ["maintain_equipment", "avoid_loss", "finish_duty"], minimumAgeYears: 14 }),
  objectAction({ key: "object.mend", recordKind: "缝补记录", expressions: ["缝补过{target}", "替{target}补过破损"], completion: ["最后把裂开的地方重新接好了"], slots: [slot("target", ["object.textile", "object.clothing", "object.wearable"])], skills: ["tailoring", "leatherworking"], profiles: ["craft", "precise"], outcomes: ["restored", "improved", "damaged"], outcomePhrases: { restored: ["最后把裂开的地方重新接好了"], improved: ["补过以后，破损处不再继续张开"], damaged: ["但针脚不稳，反而扯坏了边缘"] }, motivations: ["maintain_equipment", "avoid_loss"], minimumAgeYears: 14 }),
  objectAction({ key: "object.adjust", recordKind: "调校记录", expressions: ["调整过{target}", "给{target}重新调过位置和松紧"], completion: ["最后把它调到了更合用的状态"], slots: [slot("target", ["object.furniture", "object.mechanism", "object.container", "object.tool"])], skills: ["mechanisms", "fine_handling", "repair"], profiles: ["craft", "precise"], outcomes: ["improved", "stabilized", "failed"], outcomePhrases: { improved: ["最后把它调到了更合用的状态"], stabilized: ["调整以后，它不再像先前那样晃动"], failed: ["但反复调过以后，问题仍然存在"] }, motivations: ["maintain_equipment", "practice_skill"] }),
  objectAction({ key: "object.reinforce", recordKind: "加固记录", expressions: ["加固过{target}", "给{target}补强过薄弱处"], completion: ["最后让它比原先稳固了些"], slots: [slot("target", ["object.furniture", "object.mechanism"])], skills: ["construction", "carpentry", "repair"], profiles: ["craft", "physical"], outcomes: ["improved", "stabilized", "damaged"], outcomePhrases: { improved: ["最后让它比原先稳固了些"], stabilized: ["加固以后，原本松动的地方稳了下来"], damaged: ["但加固时用力不当，损伤了相邻部分"] }, motivations: ["avoid_loss", "maintain_equipment"] }),
  objectAction({ key: "object.polish", recordKind: "打磨记录", expressions: ["打磨过{target}", "把{target}表面修整过"], completion: ["最后把粗糙处磨平了不少"], slots: [slot("target", ["object.furniture", "object.metal", "object.wood", "object.jewelry"])], skills: ["fine_handling", "carpentry", "metalworking"], profiles: ["craft", "precise"], outcomes: ["improved", "damaged", "abandoned"], outcomePhrases: { improved: ["最后把粗糙处磨平了不少"], damaged: ["但磨得过深，表面留下了损伤"], abandoned: ["只处理了一小部分便停了手"] } }),
  objectAction({ key: "object.assemble", recordKind: "组装记录", expressions: ["组装过{target}", "把{target}的部件装到一起过"], completion: ["最后把各部分接成了可以使用的整体"], slots: [slot("target", ["object.mechanism", "object.furniture"])], skills: ["mechanisms", "fine_handling", "construction"], profiles: ["craft", "precise"], outcomes: ["completed", "partially_completed", "failed"], outcomePhrases: { completed: ["最后把各部分接成了可以使用的整体"], partially_completed: ["主体虽然装好了，仍有几处需要继续调整"], failed: ["但部件彼此不合，最后没能装成"] }, minimumAgeYears: 14 }),
  objectAction({ key: "object.disassemble", recordKind: "拆卸记录", expressions: ["拆开过{target}", "把{target}分解检查过"], completion: ["最后把需要拆下的部分完整卸了下来"], slots: [slot("target", ["object.mechanism", "object.furniture"])], skills: ["mechanisms", "fine_handling", "repair"], profiles: ["craft", "precise"], outcomes: ["completed", "learned", "damaged"], outcomePhrases: { completed: ["最后把需要拆下的部分完整卸了下来"], learned: ["拆开后也看清了内部的构造"], damaged: ["但拆卸时折损了其中一个部分"] }, motivations: ["learn_more", "maintain_equipment"], minimumAgeYears: 14 }),
  objectAction({ key: "object.make", recordKind: "制作记录", expressions: ["制作过{product}", "把{product}做了出来"], completion: ["最后把成品完整做了出来"], slots: [slot("product", ["object.item", "object.furniture"])], skills: ["carpentry", "metalworking", "tailoring", "leatherworking", "ceramics", "fine_handling"], domains: [{ key: "activity.precision_work", weight: 1 }, { key: "activity.manual_labor", weight: 0.5 }], profiles: ["craft", "precise"], outcomes: ["completed", "partially_completed", "damaged", "abandoned"], outcomePhrases: { completed: ["最后把成品完整做了出来"], improved: ["制作时反复调整过几次，最后做出的成品更合用"], partially_completed: ["成品虽然已经成形，仍有些地方没能收好"], damaged: ["但制作中出了差错，成品留下了损坏"], abandoned: ["材料已经动过，最后却没能做成"] }, motivations: ["earn_living", "practice_skill", "finish_duty"], minimumAgeYears: 14, entityHistoryPolicy: "single_origin" }),
  objectAction({ key: "object.read", recordKind: "阅读记录", expressions: ["读过{evidence}", "把{evidence}上的内容读过一遍"], completion: ["后来把能读的内容读完了"], slots: [slot("evidence", READABLE)], skills: ["literacy", "research"], domains: [{ key: "activity.knowledge_work", weight: 1 }], profiles: ["knowledge", "precise"], outcomes: ["learned", "verified", "partially_completed", "abandoned"], outcomePhrases: { learned: ["后来从中知道了一些原先不了解的事"], verified: ["其中的内容证实了先前的一处猜想"], partially_completed: ["有些地方仍没读懂，只弄清了其中一部分"], abandoned: ["但没能把上面的内容读完"] }, motivations: ["learn_more", "verify_doubt"] }),
  objectAction({ key: "object.write", recordKind: "书写记录", expressions: ["在{target}上写过东西", "用{target}留下过一段文字"], completion: ["最后把要写的内容完整留下了"], slots: [slot("target", ["object.paper", "object.readable"])], skills: ["literacy", "creative_writing"], profiles: ["knowledge", "precise"], outcomes: ["completed", "partially_completed", "damaged"], outcomePhrases: { completed: ["最后把要写的内容完整留下了"], partially_completed: ["只来得及写下其中最要紧的部分"], damaged: ["但书写时弄坏了纸面"] }, motivations: ["finish_duty", "learn_more", "help_someone"] }),
  objectAction({ key: "object.copy", recordKind: "抄录记录", expressions: ["抄录过{evidence}", "把{evidence}上的内容誊写过"], completion: ["最后留下了一份完整的抄本"], slots: [slot("evidence", READABLE)], skills: ["literacy", "administration"], profiles: ["knowledge", "precise"], outcomes: ["completed", "partially_completed", "failed"], outcomePhrases: { completed: ["最后留下了一份完整的抄本"], partially_completed: ["只抄下了其中最重要的部分"], failed: ["但字迹或光线使内容无法继续辨认"] }, motivations: ["protect_property", "learn_more", "finish_duty"] }),
  objectAction({ key: "object.record", recordKind: "登记记录", expressions: ["登记过{evidence}", "把{evidence}的情况记入过册中"], completion: ["最后把该记的情况登记完整了"], slots: [slot("evidence", ANY_OBJECT)], skills: ["administration", "literacy", "numeracy"], profiles: ["knowledge", "precise", "routine"], outcomes: ["completed", "verified", "partially_completed"], outcomePhrases: { completed: ["最后把该记的情况登记完整了"], verified: ["登记时还核对出了先前的一处差异"], partially_completed: ["只记下了当时能够确认的部分"] }, motivations: ["keep_order", "finish_duty"] }),
  objectAction({ key: "object.calculate", recordKind: "核算记录", expressions: ["核算过{evidence}相关的数目", "算过{evidence}相关的数量和账目"], completion: ["最后把能够核对的数目算清了"], slots: [slot("evidence", ANY_OBJECT, { referenceMode: "definition_kind" })], skills: ["numeracy", "administration"], profiles: ["knowledge", "precise"], outcomes: ["completed", "verified", "failed"], outcomePhrases: { completed: ["最后把能够核对的数目算清了"], verified: ["计算结果确认了账目中的差异"], failed: ["但现有数字不足以算出可靠结果"] }, motivations: ["verify_doubt", "avoid_loss"], minimumAgeYears: 14 }),
  objectAction({ key: "object.verify", recordKind: "核验记录", expressions: ["核验过{evidence}", "检查过{evidence}的情况"], completion: ["最后确认了其中能够查证的部分"], slots: [slot("evidence", ANY_OBJECT)], skills: ["investigation", "research", "observation"], profiles: ["knowledge", "precise"], outcomes: ["verified", "discovered", "failed"], outcomePhrases: { verified: ["最后确认了其中能够查证的部分"], discovered: ["核验时发现了先前没有注意到的矛盾"], failed: ["但证据不足，最后仍没法确认"] }, motivations: ["verify_doubt", "learn_more"] }),
  objectAction({ key: "object.investigate", recordKind: "调查记录", expressions: ["调查过{evidence}", "围绕{evidence}查找过线索"], completion: ["最后把能找到的线索整理到了一起"], slots: [slot("evidence", ANY_OBJECT)], skills: ["investigation", "searching", "observation"], profiles: ["knowledge", "precise", "stealth"], outcomes: ["learned", "discovered", "verified", "failed"], outcomePhrases: { learned: ["也因此弄清了事情的一部分经过"], discovered: ["调查中发现了一条新的线索"], verified: ["最后排除了一种不可靠的解释"], failed: ["但线索在关键处断了"] }, motivations: ["learn_more", "verify_doubt"] }),
  objectAction({ key: "object.deliver", recordKind: "递送记录", expressions: ["递送过{target}", "把{target}送出去过"], completion: ["最后把它送到了约定的地方"], slots: [slot("target", MOVABLE)], skills: ["walking", "navigation", "administration"], profiles: ["travel", "routine"], outcomes: ["delivered", "lost", "damaged", "abandoned"], outcomePhrases: { delivered: ["最后把它送到了约定的地方"], lost: ["但它在途中遗失了"], damaged: ["送达时，它已经在路上受了损"], abandoned: ["最后没能把它送到目的地"] }, motivations: ["follow_request", "finish_duty", "earn_living"] }),
  objectAction({ key: "object.lose", recordKind: "遗失记录", expressions: ["遗失过{possession}", "一度找不到{possession}"], completion: ["后来确认它确实已经不在原处"], slots: [slot("possession", MOVABLE)], skills: [], profiles: ["general", "travel"], outcomes: ["lost", "recovered", "abandoned"], outcomePhrases: { lost: ["后来确认它确实已经不在原处"], recovered: ["所幸后来又把它找了回来"], abandoned: ["找过一阵以后，只能暂且作罢"] }, motivations: [], circumstances: ["unexpectedly"], aspects: ["single_episode"], maximumMannerCount: 0 }),
  objectAction({ key: "object.recover", recordKind: "寻回记录", expressions: ["寻找过{possession}", "试着找回遗失的{possession}"], completion: ["最后把它重新拿回了手里"], slots: [slot("possession", MOVABLE)], skills: ["searching", "tracking", "investigation"], profiles: ["knowledge", "travel", "precise"], outcomes: ["retrieved", "discovered", "failed"], outcomePhrases: { retrieved: ["最后把它重新拿回了手里"], discovered: ["寻找时还发现了它被移动过的痕迹"], failed: ["但那一次最终没能找回"] }, motivations: ["recover_item", "protect_property"] }),
  objectAction({ key: "object.sharpen", recordKind: "磨刃记录", expressions: ["磨过{target}的刃口", "给{target}重新开过刃"], completion: ["最后让刃口恢复了可用的锋利程度"], slots: [slot("target", ["object.blade", "object.tool"])], skills: ["metalworking", "fine_handling"], profiles: ["craft", "precise"], outcomes: ["improved", "damaged", "failed"], outcomePhrases: { improved: ["最后让刃口恢复了可用的锋利程度"], damaged: ["但角度失准，刃口反而留下了缺损"], failed: ["当时缺少合用的磨具，最后没能磨好"] }, motivations: ["maintain_equipment", "practice_skill"] }),
  objectAction({ key: "object.wrap", recordKind: "包裹记录", expressions: ["用{material}包好过{content}", "用{material}把{content}包起来过"], completion: ["最后把里面的东西包裹妥当了"], slots: [slot("content", ["object.tiny_item"]), slot("material", ["object.paper"])], skills: ["fine_handling"], profiles: ["precise", "routine"], outcomes: ["protected", "concealed", "damaged"], outcomePhrases: { protected: ["最后把里面的东西包裹妥当了"], concealed: ["裹好以后，里面的东西不再直接露在外面"], damaged: ["但包裹时压伤了里面的东西"] }, motivations: ["protect_property", "stay_hidden"] }),
  objectAction({ key: "object.unwrap", recordKind: "拆包记录", expressions: ["拆开过包着{content}的{material}", "解开过包裹{content}的{material}"], completion: ["最后把里面的东西完整取了出来"], slots: [slot("content", ["object.tiny_item"]), slot("material", ["object.paper"])], skills: ["fine_handling"], profiles: ["precise", "knowledge"], outcomes: ["retrieved", "discovered", "damaged"], outcomePhrases: { retrieved: ["最后把里面的东西完整取了出来"], discovered: ["拆开后才看清里面究竟是什么"], damaged: ["但拆包时不慎伤到了里面的东西"] }, motivations: ["learn_more", "recover_item"] }),

  // 交换与所有权（8；涉及具体对方的版本由共同事件提交）。动作写“谈过/商量过”，
  // 结果再决定成交或作罢，避免“已经买下但交易失败”的自相矛盾。
  objectAction({ key: "object.trade", recordKind: "交易记录", expressions: ["与{participant}谈过以{trade_good}交换的条件"], completion: ["最后完成了那次交换"], slots: [slot("trade_good", ["object.item", "resource.valuable"])], participantRole: "counterparty", skills: ["negotiation", "numeracy", "persuasion"], profiles: ["social", "routine", "precise"], minimumAgeYears: 18, aspects: ["single_episode", "first_attempt"], outcomes: ["exchanged", "prevented_loss", "abandoned"], outcomePhrases: { exchanged: ["最后完成了那次交换"], prevented_loss: ["谨慎核对条件以后，避开了一次明显的损失"], abandoned: ["但条件没有谈妥，最后没有继续"] }, motivations: ["complete_exchange", "earn_living", "avoid_loss"] }),
  objectAction({ key: "object.buy", recordKind: "购入记录", expressions: ["向{participant}谈过买下{trade_good}"], completion: ["最后把它买了下来"], slots: [slot("trade_good", ["object.item", "resource.valuable"])], participantRole: "counterparty", skills: ["negotiation", "numeracy", "persuasion"], profiles: ["social", "routine", "precise"], minimumAgeYears: 18, aspects: ["single_episode", "first_attempt"], outcomes: ["acquired", "prevented_loss", "abandoned"], outcomePhrases: { acquired: ["最后把它买了下来"], prevented_loss: ["谨慎核对价钱以后，没有接受明显吃亏的条件"], abandoned: ["但价钱没有谈妥，最后没有买下"] }, motivations: ["complete_exchange", "earn_living", "avoid_loss"] }),
  objectAction({ key: "object.sell", recordKind: "售出记录", expressions: ["同{participant}谈过卖出{trade_good}"], completion: ["最后完成了出售"], slots: [slot("trade_good", ["object.item", "resource.valuable"])], participantRole: "counterparty", skills: ["negotiation", "numeracy", "persuasion"], profiles: ["social", "routine", "precise"], minimumAgeYears: 18, aspects: ["single_episode", "first_attempt"], outcomes: ["exchanged", "prevented_loss", "abandoned"], outcomePhrases: { exchanged: ["最后完成了出售"], prevented_loss: ["核对条件以后，没有以明显不合适的价钱出手"], abandoned: ["但条件没有谈妥，最后没有卖出"] }, motivations: ["complete_exchange", "earn_living", "avoid_loss"] }),
  objectAction({ key: "object.borrow", recordKind: "借用记录", expressions: ["向{participant}商量过借用{trade_good}"], completion: ["最后得以暂时使用它"], slots: [slot("trade_good", ["object.item", "resource.valuable"])], participantRole: "counterparty", skills: ["negotiation", "persuasion"], profiles: ["social", "routine"], minimumAgeYears: 18, aspects: ["single_episode", "first_attempt"], outcomes: ["acquired", "abandoned"], outcomePhrases: { acquired: ["最后得以暂时使用它"], abandoned: ["但对方没有答应，最后没有借到"] }, motivations: ["follow_request", "finish_duty"] }),
  objectAction({ key: "object.lend", recordKind: "借出记录", expressions: ["同{participant}商量过把{trade_good}借给对方"], completion: ["最后把它交给了借用的一方"], slots: [slot("trade_good", ["object.item", "resource.valuable"])], participantRole: "counterparty", skills: ["negotiation", "persuasion"], profiles: ["social", "routine"], minimumAgeYears: 18, aspects: ["single_episode", "first_attempt"], outcomes: ["delivered", "abandoned"], outcomePhrases: { delivered: ["最后把它交给了借用的一方"], abandoned: ["但双方没有谈妥，最后没有借出"] }, motivations: ["help_someone", "follow_request"] }),
  objectAction({ key: "object.give", recordKind: "赠予记录", expressions: ["把{trade_good}赠给过{participant}"], completion: ["最后把它送了出去"], slots: [slot("trade_good", ["object.item", "resource.valuable"])], participantRole: "counterparty", skills: ["negotiation", "persuasion"], profiles: ["social", "routine"], minimumAgeYears: 18, aspects: ["single_episode"], outcomes: ["delivered"], outcomePhrases: { delivered: ["最后把它送了出去"] }, motivations: ["help_someone", "follow_request"] }),
  objectAction({ key: "object.receive", recordKind: "收受记录", expressions: ["从{participant}那里收下过{trade_good}"], completion: ["最后把它收了下来"], slots: [slot("trade_good", ["object.item", "resource.valuable"])], participantRole: "counterparty", skills: ["negotiation"], profiles: ["social", "routine"], minimumAgeYears: 18, aspects: ["single_episode"], outcomes: ["acquired"], outcomePhrases: { acquired: ["最后把它收了下来"] }, motivations: ["complete_exchange", "help_someone"], maximumMannerCount: 0 }),
  objectAction({ key: "object.return", recordKind: "归还记录", expressions: ["把{trade_good}归还给过{participant}"], completion: ["最后把它交还了回去"], slots: [slot("trade_good", ["object.item", "resource.valuable"])], participantRole: "counterparty", skills: ["negotiation"], profiles: ["social", "routine"], minimumAgeYears: 18, aspects: ["single_episode"], outcomes: ["returned"], outcomePhrases: { returned: ["最后把它交还了回去"] }, motivations: ["finish_duty", "follow_request"] }),

  // 生计、照护、知识与艺术（18）
  placeAction({ key: "work.construct", categoryKey: "work", recordKind: "施工记录", expressions: ["参与过搭建和修整", "做过一段施工活计"], completion: ["最后把负责的部分搭建完成了"], skills: ["construction", "carpentry"], domains: [{ key: "activity.manual_labor", weight: 1 }], profiles: ["craft", "physical"], placeSignals: ["place.construction", "place.workshop"], motivations: ["earn_living", "finish_duty"] }),
  placeAction({ key: "work.cook", categoryKey: "work", recordKind: "烹饪记录", expressions: ["做过一顿饭食", "料理过食物"], completion: ["最后把食物妥善做熟了"], skills: ["cooking"], profiles: ["craft", "care"], placeSignals: ["place.kitchen", "place.camp"], motivations: ["help_someone", "earn_living"] }),
  placeAction({ key: "work.preserve_food", categoryKey: "work", recordKind: "储食记录", expressions: ["处理过一批需要保存的食物", "做过食物储存的活计"], completion: ["最后让那批食物更耐存放了"], skills: ["food_preservation", "cooking"], profiles: ["craft", "precise"], placeSignals: ["place.kitchen", "place.storage"], motivations: ["avoid_loss", "finish_duty"] }),
  placeAction({ key: "work.farm", categoryKey: "work", recordKind: "农事记录", expressions: ["做过一段农事", "照料过田地里的作物"], completion: ["最后完成了当时那一轮田间活计"], skills: ["farming"], domains: [{ key: "social.rural", weight: 1 }], profiles: ["physical", "routine", "care"], placeSignals: ["place.farmland"], motivations: ["earn_living", "finish_duty"] }),
  placeAction({ key: "work.gather", categoryKey: "work", recordKind: "采集记录", expressions: ["采集过一批可用的东西", "在附近做过采集"], completion: ["最后带回了能够安全辨认的收获"], skills: ["gathering", "survival"], profiles: ["travel", "knowledge", "physical"], placeSignals: ["place.wild", "place.rural"], outcomes: ["acquired", "learned", "failed"], outcomePhrases: { acquired: ["最后带回了能够安全辨认的收获"], learned: ["也因此记住了附近资源出现的位置"], failed: ["但那一次没有找到可靠的收获"] }, motivations: ["earn_living", "learn_more"] }),
  placeAction({ key: "work.hunt", categoryKey: "work", recordKind: "狩猎记录", expressions: ["参加过一次狩猎", "追寻过一头猎物"], completion: ["最后完成了那次追猎"], skills: ["hunting", "tracking", "ranged_aiming"], profiles: ["travel", "stealth", "conflict"], placeSignals: ["place.wild", "place.hunting_ground"], outcomes: ["completed", "escaped", "failed", "damaged"], outcomePhrases: { completed: ["最后完成了那次追猎"], escaped: ["遇到危险以后及时脱了身"], failed: ["但猎物最终摆脱了追踪"], damaged: ["那次追猎也给其留下了伤损"] }, motivations: ["earn_living", "practice_skill"] }),
  placeAction({ key: "work.fish", categoryKey: "work", recordKind: "捕鱼记录", expressions: ["捕过鱼", "在水边下过捕捞工具"], completion: ["最后收起了当时的渔获"], skills: ["fishing", "swimming"], profiles: ["routine", "care", "travel"], placeSignals: ["place.water", "place.shore"], outcomes: ["acquired", "failed", "abandoned"], outcomePhrases: { acquired: ["最后收起了当时的渔获"], failed: ["但那一次没有得到收获"], abandoned: ["天气或水势变化以后便收了手"] }, motivations: ["earn_living", "practice_skill"] }),
  placeAction({ key: "work.handle_animal", categoryKey: "work", recordKind: "牲畜照料记录", expressions: ["照料过动物", "做过一段饲养和驯导的活计"], completion: ["最后让照料的动物安定了下来"], skills: ["animal_handling", "caregiving"], profiles: ["care", "routine", "physical"], placeSignals: ["place.stable", "place.farm"], outcomes: ["stabilized", "protected", "failed"], outcomePhrases: { stabilized: ["最后让照料的动物安定了下来"], protected: ["及时照料以后，动物避开了进一步的伤害"], failed: ["但那次没能让它听从引导"] }, motivations: ["help_someone", "earn_living", "prevent_harm"] }),
  placeAction({ key: "care.first_aid", categoryKey: "care", recordKind: "急救记录", expressions: ["做过一次紧急处置", "替伤者处理过眼前的伤势"], completion: ["最后让最紧迫的情况稳定了下来"], skills: ["first_aid", "medicine"], domains: [{ key: "event.medical_treatment", weight: 1 }], profiles: ["care", "precise"], outcomes: ["stabilized", "rescued", "failed", "interrupted"], outcomePhrases: { stabilized: ["最后让最紧迫的情况稳定了下来"], rescued: ["及时处置为伤者争取到了继续救治的机会"], failed: ["但当时的条件不足以控制伤势"], interrupted: ["处置中途因为危险不得不停下"] }, motivations: ["prevent_harm", "help_someone"], aspects: ["single_episode", "urgent_response"] }),
  placeAction({ key: "care.caregiving", categoryKey: "care", recordKind: "照护记录", expressions: ["照护过需要帮助的人", "做过一段日常照护"], completion: ["最后把当时需要照料的事情安顿好了"], skills: ["caregiving", "medicine"], profiles: ["care", "routine"], outcomes: ["completed", "improved", "stabilized"], outcomePhrases: { completed: ["最后把当时需要照料的事情安顿好了"], improved: ["持续照料以后，对方的状态好转了一些"], stabilized: ["照护期间没有让情况继续恶化"] }, motivations: ["help_someone", "prevent_harm"], aspects: ["single_episode", "extended_period", "habitual_period", "occasional_period"], excludedMannerKeys: ["repeatedly", "intermittently"] }),
  placeAction({ key: "knowledge.research", categoryKey: "knowledge", recordKind: "研究记录", expressions: ["查找和整理过一批资料", "为一个问题做过查证"], completion: ["最后整理出了能够确认的结论"], skills: ["research", "literacy", "investigation"], domains: [{ key: "activity.knowledge_work", weight: 1 }], profiles: ["knowledge", "precise"], placeSignals: ["place.study", "place.archive", "place.indoor"], outcomes: ["learned", "verified", "failed"], outcomePhrases: { learned: ["最后整理出了能够确认的结论"], verified: ["查证结果排除了一种错误解释"], failed: ["但资料之间互相矛盾，没能得到结论"] }, motivations: ["learn_more", "verify_doubt"] }),
  placeAction({ key: "knowledge.administer", categoryKey: "knowledge", recordKind: "管理记录", expressions: ["排过一轮事务", "登记和调配过一批事情"], completion: ["最后把相关事务安排妥当了"], skills: ["administration", "numeracy", "literacy"], domains: [{ key: "social.formal_work", weight: 1 }], profiles: ["knowledge", "routine", "precise"], placeSignals: ["place.workplace", "place.indoor"], outcomes: ["organized", "completed", "prevented_loss"], outcomePhrases: { organized: ["最后把相关事务安排妥当了"], completed: ["最后按时交清了手上的记录"], prevented_loss: ["核对时及时发现并改正了一处差错"] }, motivations: ["finish_duty", "keep_order"] }),
  placeAction({ key: "art.create_visual", categoryKey: "art", recordKind: "绘制记录", expressions: ["画过一幅图样", "做过一段绘画创作"], completion: ["最后把想表达的形象留在了画面上"], skills: ["visual_art"], profiles: ["craft", "precise"], outcomes: ["completed", "partially_completed", "abandoned"], motivations: ["practice_skill", "finish_duty"] }),
  placeAction({ key: "art.sculpt", categoryKey: "art", recordKind: "塑形记录", expressions: ["做过一件塑形作品", "雕刻过一件东西"], completion: ["最后让作品有了完整的形体"], skills: ["sculpture", "fine_handling"], profiles: ["craft", "physical"], placeSignals: ["place.workshop", "place.indoor"], motivations: ["practice_skill", "earn_living"] }),
  placeAction({ key: "art.perform_music", categoryKey: "art", recordKind: "演奏记录", expressions: ["演奏过一段乐曲", "当众奏过乐"], completion: ["最后把那段曲子完整奏完了"], skills: ["music"], profiles: ["social", "precise"], outcomes: ["completed", "interrupted", "failed"], outcomePhrases: { failed: ["但那次演奏没能完整进行下去"] }, motivations: ["practice_skill", "earn_living"], excludedMannerKeys: ["discreet", "without_notice"] }),
  placeAction({ key: "art.sing", categoryKey: "art", recordKind: "演唱记录", expressions: ["唱过一段歌", "在人前演唱过"], completion: ["最后把那段歌完整唱完了"], skills: ["singing"], profiles: ["social", "precise"], outcomes: ["completed", "interrupted", "failed"], outcomePhrases: { failed: ["但那次演唱没能完整进行下去"] }, motivations: ["practice_skill", "earn_living"], excludedMannerKeys: ["discreet", "without_notice"] }),
  placeAction({ key: "art.dance", categoryKey: "art", recordKind: "舞蹈记录", expressions: ["跳过一段舞", "参加过一次舞蹈表演"], completion: ["最后把整段动作完成了"], skills: ["dance", "balance"], profiles: ["physical", "precise", "social"], outcomes: ["completed", "interrupted", "failed"], outcomePhrases: { failed: ["但那次舞蹈没能完整进行下去"] }, motivations: ["practice_skill", "earn_living"], excludedMannerKeys: ["discreet", "without_notice"] }),
  placeAction({ key: "art.act", categoryKey: "art", recordKind: "表演记录", expressions: ["扮演过一个角色", "参加过一次表演"], completion: ["最后把那场表演完整演了下来"], skills: ["acting"], profiles: ["social", "precise"], outcomes: ["completed", "interrupted", "failed"], outcomePhrases: { failed: ["但那次表演没能完整进行下去"] }, motivations: ["practice_skill", "earn_living"], excludedMannerKeys: ["discreet", "without_notice"] }),
  placeAction({ key: "art.write", categoryKey: "art", recordKind: "创作记录", expressions: ["写过一段故事或诗句", "做过一段文字创作"], completion: ["最后把那段文字完整写了下来"], skills: ["creative_writing", "literacy"], profiles: ["knowledge", "precise"], outcomes: ["completed", "partially_completed", "abandoned"], motivations: ["practice_skill", "learn_more"] }),
  placeAction({ key: "work.track", categoryKey: "work", recordKind: "追踪记录", expressions: ["循着痕迹追踪过目标", "辨认过一段目标留下的踪迹"], completion: ["最后判断出了目标离开的方向"], skills: ["tracking", "observation"], profiles: ["travel", "knowledge", "stealth"], placeSignals: ["place.wild", "place.rural"], outcomes: ["learned", "discovered", "lost", "failed"], outcomePhrases: { learned: ["最后判断出了目标离开的方向"], discovered: ["追踪时发现了一处更新的痕迹"], lost: ["但痕迹在途中断了"], failed: ["当时的地面没有留下足够线索"] }, motivations: ["learn_more", "recover_item"] }),
  placeAction({ key: "survival.make_camp", categoryKey: "survival", recordKind: "扎营记录", expressions: ["搭过一处临时营地", "在这里安排过一夜落脚处"], completion: ["最后把过夜所需的地方安顿好了"], skills: ["survival", "construction"], profiles: ["travel", "craft", "physical"], placeSignals: ["place.wild", "place.camp"], outcomes: ["completed", "protected", "abandoned"], outcomePhrases: { completed: ["最后把过夜所需的地方安顿好了"], protected: ["那处临时营地挡住了当时最直接的风雨和危险"], abandoned: ["但环境不合适，最后没有在那里过夜"] }, motivations: ["seek_shelter", "prepare_travel"] }),
  placeAction({ key: "movement.jump_obstacle", categoryKey: "movement", recordKind: "跨越记录", expressions: ["跳过一处障碍", "借着助跑跨过一段间隙"], completion: ["最后稳稳落在了另一边"], skills: ["jumping", "balance"], profiles: ["physical", "travel"], placeSignals: ["place.obstacle", "place.wild"], outcomes: ["completed", "damaged", "failed"], outcomePhrases: { completed: ["最后稳稳落在了另一边"], damaged: ["虽然跨了过去，落地时还是受了伤"], failed: ["但起跳以后没能越过那处障碍"] }, motivations: ["prepare_travel", "practice_skill"] }),
  placeAction({ key: "movement.climb", categoryKey: "movement", recordKind: "攀爬记录", expressions: ["攀爬过一处高差", "借着抓点向上爬过"], completion: ["最后安全抵达了上方可以落脚的位置"], skills: ["climbing", "balance"], profiles: ["physical", "travel"], placeSignals: ["place.climbable", "place.wild"], outcomes: ["completed", "damaged", "failed"], outcomePhrases: { completed: ["最后安全抵达了上方可以落脚的位置"], damaged: ["攀爬途中滑落，留下了伤损"], failed: ["但没有找到足够稳固的抓点"] }, motivations: ["prepare_travel", "practice_skill"] }),
  objectAction({ key: "object.throw", recordKind: "投掷记录", expressions: ["投掷过{target}", "把{target}掷向过远处"], completion: ["最后让它落在了预想的范围里"], slots: [slot("target", ["object.throwable"])], skills: ["throwing"], profiles: ["physical", "precise"], outcomes: ["moved", "damaged", "failed"], outcomePhrases: { moved: ["最后让它落在了预想的范围里"], damaged: ["但落地时把它摔坏了"], failed: ["那一次投掷偏离了预想方向"] }, motivations: ["practice_skill", "finish_duty"] }),

  // 跨人物共同事件（10，随机生成禁用）
  participantAction({ key: "social.meet", role: "counterparty", recordKind: "会面记录", expressions: ["与{participant}见过面", "和{participant}有过一次会面"], completion: ["那次会面后来平稳结束了"] }),
  participantAction({ key: "social.ask", role: "counterparty", recordKind: "询问记录", expressions: ["向{participant}问过一件事", "找{participant}打听过消息"], completion: ["最后从对方那里得到了一部分回答"], skills: ["persuasion", "investigation"], profiles: ["social", "knowledge"], outcomes: ["learned", "refused", "failed"], outcomePhrases: { learned: ["最后从对方那里得到了一部分回答"], refused: ["但对方不愿回答"], failed: ["对方知道的情况也不足以解开疑问"] }, motivations: ["learn_more", "verify_doubt"] }),
  participantAction({ key: "social.help", role: "helper", recordKind: "协助记录", expressions: ["与{participant}合力做过一件事", "帮助过{participant}"], completion: ["最后替对方解决了眼前的问题"], skills: ["caregiving", "leadership"], profiles: ["social", "care"], outcomes: ["completed", "prevented_loss", "refused"], outcomePhrases: { prevented_loss: ["及时帮忙以后，对方避开了更大的损失"], refused: ["但对方最终没有接受帮助"] } }),
  participantAction({ key: "social.teach", role: "learner", recordKind: "教导记录", expressions: ["教过{participant}一项做法", "给{participant}示范过一项本事"], completion: ["最后让对方掌握了其中最基本的部分"], skills: ["teaching"], profiles: ["social", "knowledge", "care"], outcomes: ["learned", "partially_completed", "refused"], outcomePhrases: { learned: ["最后让对方掌握了其中最基本的部分"], partially_completed: ["对方只学会了其中一部分"], refused: ["但对方没有继续学下去"] }, motivations: ["help_someone", "practice_skill"] }),
  participantAction({ key: "social.accompany", role: "companion", recordKind: "同行记录", expressions: ["与{participant}同行过", "陪着{participant}走过一段"], completion: ["最后两人一同走完了那段路"], skills: ["walking", "navigation"], profiles: ["travel", "social"], outcomes: ["completed", "protected", "interrupted"], outcomePhrases: { protected: ["同行期间彼此照应，避开了一处危险"], interrupted: ["但途中发生变故，两人没有继续同行"] } }),
  participantAction({ key: "social.persuade", role: "counterparty", recordKind: "劝说记录", expressions: ["劝说过{participant}", "试着让{participant}改变主意"], completion: ["最后让对方接受了其中一部分意见"], skills: ["persuasion"], profiles: ["social", "knowledge"], outcomes: ["completed", "partially_completed", "refused"], outcomePhrases: { completed: ["最后让对方接受了其中一部分意见"], partially_completed: ["对方虽然没有完全答应，态度已经有所松动"], refused: ["但对方始终没有改变主意"] } }),
  participantAction({ key: "social.negotiate", role: "counterparty", recordKind: "谈判记录", expressions: ["与{participant}谈过条件", "和{participant}协商过一件事"], completion: ["最后双方把能够接受的条件谈定了"], skills: ["negotiation", "numeracy"], profiles: ["social", "knowledge"], outcomes: ["exchanged", "prevented_loss", "refused"], outcomePhrases: { exchanged: ["最后双方把能够接受的条件谈定了"], prevented_loss: ["谈判时守住了最不能让步的部分"], refused: ["但双方没有谈成"] }, motivations: ["complete_exchange", "avoid_loss"] }),
  participantAction({ key: "conflict.confront", role: "opponent", recordKind: "冲突记录", expressions: ["与{participant}发生过冲突", "正面拦下过{participant}"], completion: ["那场冲突后来平息了"], skills: ["unarmed_combat", "intimidation"], domains: [{ key: "event.conflict", weight: 1 }], profiles: ["conflict", "physical", "social"], outcomes: ["completed", "damaged", "escaped", "interrupted"], outcomePhrases: { damaged: ["冲突中有人或东西受了损"], escaped: ["局面失控前及时脱了身"], interrupted: ["后来有人介入，冲突才被打断"] }, motivations: ["protect_property", "prevent_harm"] }),
  participantAction({ key: "conflict.evade", role: "opponent", recordKind: "脱身记录", expressions: ["避开过{participant}的追逼", "从{participant}面前脱过身"], completion: ["最后摆脱了对方的追赶"], skills: ["evasion", "running", "stealth"], profiles: ["conflict", "travel", "stealth"], outcomes: ["escaped", "damaged", "failed"], outcomePhrases: { escaped: ["最后摆脱了对方的追赶"], damaged: ["虽然脱了身，途中仍受了伤损"], failed: ["但最后仍被对方拦住了"] }, motivations: ["seek_shelter", "prevent_harm"] }),
  participantAction({ key: "conflict.defend", role: "protected_person", recordKind: "防护记录", expressions: ["保护过{participant}", "替{participant}挡过一次危险"], completion: ["最后让对方避开了最直接的伤害"], skills: ["guarding", "evasion"], profiles: ["conflict", "care", "physical"], outcomes: ["protected", "damaged", "failed"], outcomePhrases: { protected: ["最后让对方避开了最直接的伤害"], damaged: ["保护对方时自己也受了伤损"], failed: ["但没能完全挡住危险"] }, motivations: ["prevent_harm", "help_someone"] }),
  participantAction({ key: "conflict.rescue", role: "rescued_person", recordKind: "营救记录", expressions: ["救助过{participant}", "把{participant}从危险中带出来过"], completion: ["最后让对方脱离了危险"], skills: ["first_aid", "lifting", "swimming", "survival"], profiles: ["conflict", "care", "physical"], outcomes: ["rescued", "damaged", "failed"], outcomePhrases: { rescued: ["最后让对方脱离了危险"], damaged: ["营救过程中双方都受了些伤损"], failed: ["但当时的条件不足以完成营救"] }, motivations: ["prevent_harm", "help_someone"] }),
  participantAction({ key: "conflict.blade_fight", role: "opponent", recordKind: "刃器冲突记录", expressions: ["持刃与{participant}交过手", "在持刃冲突中面对过{participant}"], completion: ["那场持刃冲突后来结束了"], skills: ["blade_combat", "evasion", "guarding"], domains: [{ key: "event.conflict", weight: 1 }], profiles: ["conflict", "physical"], outcomes: ["completed", "damaged", "escaped", "interrupted"], outcomePhrases: { damaged: ["冲突中留下了刃器造成的伤损"], escaped: ["局面恶化前及时脱了身"], interrupted: ["后来有人介入，双方才停了手"] }, motivations: ["prevent_harm", "protect_property"] }),
  participantAction({ key: "conflict.blunt_fight", role: "opponent", recordKind: "钝器冲突记录", expressions: ["持钝器与{participant}交过手", "在一场钝器冲突中面对过{participant}"], completion: ["那场冲突后来平息了"], skills: ["blunt_combat", "evasion", "guarding"], domains: [{ key: "event.conflict", weight: 1 }], profiles: ["conflict", "physical"], outcomes: ["completed", "damaged", "escaped", "interrupted"], outcomePhrases: { damaged: ["冲突中留下了撞击造成的伤损"], escaped: ["局面失控前及时脱了身"], interrupted: ["后来有人介入，冲突才停下"] }, motivations: ["prevent_harm", "protect_property"] }),
  participantAction({ key: "conflict.polearm_fight", role: "opponent", recordKind: "长柄武器冲突记录", expressions: ["持长柄武器与{participant}对峙过", "在一场长柄武器冲突中拦过{participant}"], completion: ["最后守住了当时需要控制的距离"], skills: ["polearm_combat", "guarding"], domains: [{ key: "event.conflict", weight: 1 }], profiles: ["conflict", "physical", "precise"], outcomes: ["completed", "damaged", "escaped", "interrupted"], outcomePhrases: { completed: ["最后守住了当时需要控制的距离"], damaged: ["冲突中有人被长柄武器所伤"], escaped: ["局面恶化前及时拉开距离脱了身"], interrupted: ["对峙后来被外力打断了"] }, motivations: ["prevent_harm", "protect_property"] }),
] as const;

export const CORE_CHARACTER_EVENT_ACTION_PACK: CharacterEventActionPack = {
  key: CORE_PACK_KEY,
  version: CORE_PACK_VERSION,
  actions: CORE_CHARACTER_EVENT_ACTIONS,
};

const validateAction = (entry: CharacterEventActionDefinition) => {
  if (entry.maximumMannerCount < 0 || entry.maximumMannerCount > 3) {
    throw new Error(`人物事件动作 ${entry.key} 的方式谓词数量越界`);
  }
  const roles = new Set(entry.objectSlots.map((objectSlot) => objectSlot.role));
  if (roles.size !== entry.objectSlots.length) throw new Error(`人物事件动作 ${entry.key} 重复登记物件角色`);
  const priorRoles = new Set<CharacterEventObjectReference["eventRole"]>();
  for (const objectSlot of entry.objectSlots) {
    if (objectSlot.sameTypeAsRole && !priorRoles.has(objectSlot.sameTypeAsRole)) {
      throw new Error(`人物事件动作 ${entry.key} 的同型约束必须引用前置物件角色 ${objectSlot.sameTypeAsRole}`);
    }
    if (objectSlot.containsRole && !priorRoles.has(objectSlot.containsRole)) {
      throw new Error(`人物事件动作 ${entry.key} 的容纳约束必须引用前置物件角色 ${objectSlot.containsRole}`);
    }
    priorRoles.add(objectSlot.role);
  }
  if (entry.allowedMannerKeys.some((key) => entry.excludedMannerKeys.includes(key))) {
    throw new Error(`人物事件动作 ${entry.key} 的方式白名单与排除名单冲突`);
  }
  for (const outcomeKey of entry.outcomeKeys) {
    if ((entry.outcomePhrases[outcomeKey]?.length ?? 0) === 0) {
      throw new Error(`人物事件动作 ${entry.key} 缺少结果 ${outcomeKey} 的专属表达`);
    }
  }
  const allowedTokens = new Set([...roles, ...(entry.participantRole ? ["participant"] : [])]);
  if (entry.participantRole && entry.expressions.some((expression) => !expression.includes("{participant}"))) {
    throw new Error(`人物事件动作 ${entry.key} 要求具体参与者，但表达没有引用 participant`);
  }
  for (const expression of entry.expressions) {
    for (const match of expression.matchAll(/\{([a-z_]+)\}/g)) {
      if (!allowedTokens.has(match[1]!)) throw new Error(`人物事件动作 ${entry.key} 使用了未登记占位符 ${match[1]}`);
    }
  }
};

export const resolveCharacterEventActions = (
  additionalPacks: readonly CharacterEventActionPack[] = [],
): readonly CharacterEventActionDefinition[] => {
  const packs = [CORE_CHARACTER_EVENT_ACTION_PACK, ...additionalPacks];
  const packKeys = new Set<string>();
  const actionKeys = new Set<string>();
  const actions: CharacterEventActionDefinition[] = [];
  for (const pack of packs) {
    const packIdentity = `${pack.key}@${pack.version}`;
    if (packKeys.has(packIdentity)) throw new Error(`人物事件动作包重复：${packIdentity}`);
    packKeys.add(packIdentity);
    for (const entry of pack.actions) {
      if (entry.packKey !== pack.key || entry.packVersion !== pack.version) {
        throw new Error(`人物事件动作 ${entry.key} 与所属动作包元数据不一致`);
      }
      if (actionKeys.has(entry.key)) throw new Error(`人物事件动作键冲突：${entry.key}`);
      validateAction(entry);
      actionKeys.add(entry.key);
      actions.push(entry);
    }
  }
  return actions;
};

resolveCharacterEventActions();
