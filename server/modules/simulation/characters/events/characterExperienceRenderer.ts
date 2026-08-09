import {
  CharacterExperienceContextFactSchema,
  characterEventMannerKeys,
  characterEventObjectReferences,
  type CharacterEventObjectReference,
  type CharacterEventOutcomeKey,
  type CharacterEventRecord,
  type CharacterExperienceContextFact,
  type CharacterExperienceSegment,
} from "../../../../../shared/contracts/characterEvent";
import { resolveCharacterEventActions } from "./characterEventActionCatalog";
import {
  CHARACTER_EVENT_ASPECT_PHRASES,
  CHARACTER_EVENT_MANNER_BY_KEY,
  renderCharacterEventManner,
} from "./characterEventPredicateCatalog";

export const CHARACTER_EXPERIENCE_RENDERER_VERSION = "character-experience-text-v4";

export const CHARACTER_EXPERIENCE_TIME_PREDICATES = [
  { key: "previous_days", text: "前两天", maximumDays: 2 },
  { key: "days_ago", text: "几天前", maximumDays: 7 },
  { key: "recent", text: "不久前", maximumDays: 29 },
  { key: "one_or_two_months", text: "一两个月前", maximumDays: 89 },
  { key: "months_ago", text: "几个月前", maximumDays: 179 },
  { key: "within_a_year", text: "大半年前", maximumDays: 364 },
  { key: "one_or_two_years", text: "一两年前", maximumDays: 729 },
  { key: "some_years", text: "前些年", maximumDays: 1824 },
  { key: "years_ago", text: "多年前", maximumDays: 3649 },
  { key: "long_ago", text: "很久以前", maximumDays: null },
] as const;

const NATURAL_OBJECT_NAMES: Readonly<Record<string, string>> = {
  "furniture.cabinet.drawer": "带抽屉的柜体",
  "item.paper_note.folded": "折叠纸条",
  "furniture.box.movable": "可拖动的木箱",
  "item.jewelry.ring": "小戒指",
  "clothing.jacket.canvas": "旧帆布外套",
  "container.backpack.canvas": "小帆布背包",
};

const stableNumber = (value: string) => {
  let result = 2166136261;
  for (const character of value) {
    result ^= character.codePointAt(0) ?? 0;
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
};

const pickVariant = <T>(entries: readonly T[], seed: string): T => {
  const selected = entries[stableNumber(seed) % entries.length];
  if (selected === undefined) throw new Error("人物经历表达目录不能为空");
  return selected;
};

const objectTerm = (object: CharacterEventObjectReference) => {
  return {
    // 玩家看到并可交互的范围只包含正式名称；量词与指示词不属于实体引用。
    text: NATURAL_OBJECT_NAMES[object.typeKey] ?? object.displayName,
    referenceKey: object.referenceMode === "entity_instance"
      ? `object-instance:${object.entityId}`
      : `object-kind:${object.definitionKey}@${object.definitionVersion}`,
  };
};

const relativeTimePhrase = (event: CharacterEventRecord, observedAt: string) => {
  const predicateSet = event.skeleton.predicateSet;
  const days = Math.max(0, Math.floor(
    (new Date(observedAt).getTime() - new Date(event.skeleton.occurredAtWorldTime).getTime()) / 86_400_000,
  ));
  if (predicateSet.lifeStageKey === "childhood") return "小时候";
  if (predicateSet.lifeStageKey === "adolescence") return "少年时";
  if (predicateSet.lifeStageKey === "early_adulthood" && days > 1824) return "刚成年那几年";
  if (predicateSet.lifeStageKey === "later_adulthood" && days > 1824) return "年纪渐长以后";
  return CHARACTER_EXPERIENCE_TIME_PREDICATES
    .find((entry) => entry.maximumDays === null || days <= entry.maximumDays)!.text;
};

const textSegment = (text: string): CharacterExperienceSegment => ({ kind: "text", text });

const appendText = (segments: CharacterExperienceSegment[], text: string) => {
  if (!text) return;
  const previous = segments.at(-1);
  if (previous?.kind === "text") previous.text += text;
  else segments.push(textSegment(text));
};

const fallbackOutcomePhrase = (
  actionRootKey: string,
  outcomeKey: CharacterEventOutcomeKey,
  hasObject: boolean,
) => {
  if (outcomeKey === "improved" && actionRootKey === "object.repair") return "修过以后，原先的故障减轻了";
  if (outcomeKey === "completed") {
    const phrases: Readonly<Record<string, string>> = {
      "place.rest": "休息过后便恢复了行动",
      "place.work_shift": "最后顺利交了班",
      "object.move": "最后把它安稳移到了别处",
      "object.search": "最后把能查的地方都查完了",
      "object.read": "后来把能读的内容读完了",
      "object.repair": "最后让它恢复了原有用途",
      "object.make": "最后把成品完整做了出来",
      "object.conceal": "最后把东西藏妥了",
      "place.confront": "那场冲突后来平息了",
    };
    return phrases[actionRootKey] ?? "最后完成了当时要做的事";
  }
  if (outcomeKey === "damaged") {
    if (actionRootKey === "object.repair") return "但处理失误，又给它添了一处损坏";
    if (actionRootKey === "object.make") return "但制作中出了差错，成品留下了损坏";
    return hasObject ? "但它在过程中受了损" : "但过程中出了差错，现场留下了损坏";
  }
  const phrases: Partial<Record<CharacterEventOutcomeKey, string>> = {
    improved: "处理以后，情况有所改善",
    prevented_loss: "这番处置免去了更大的损失",
    learned: "后来也因此弄明白了一些原先不知道的事",
    exchanged: "后来完成了那次交换",
    concealed: "最后没有让它留在明面上",
    abandoned: "但这件事最终没有做完",
  };
  return phrases[outcomeKey] ?? "那件事后来有了结果";
};

const renderFrozenAction = (
  segments: CharacterExperienceSegment[],
  event: CharacterEventRecord,
) => {
  const action = event.skeleton.actionLexeme;
  appendText(segments, action.beforeObject);
  if (event.skeleton.object) {
    const object = objectTerm(event.skeleton.object);
    segments.push({ kind: "reference", text: object.text, referenceKey: object.referenceKey });
  }
  appendText(segments, action.afterObject);
};

const actionByKey = new Map(resolveCharacterEventActions().map((action) => [action.key, action] as const));

/**
 * 语义骨架可以保存多个谓词，但玩家正文只投影一个真正有辨识度的过程信息。
 * 次数、持续和阶段优先于方式；“一点点地”这类泛化过程词不单独占用正文。
 */
const visibleProcessQualifier = (event: CharacterEventRecord) => {
  const aspectKey = event.skeleton.predicateSet.aspectKey;
  if (aspectKey !== "single_episode" && aspectKey !== "gradual_process") {
    return CHARACTER_EVENT_ASPECT_PHRASES[aspectKey];
  }
  const dimensionOrder = ["care", "competence", "method", "strategy", "pace", "attitude", "social"];
  const selected = characterEventMannerKeys(event.skeleton)
    .map((key, index) => ({
      key,
      index,
      dimension: CHARACTER_EVENT_MANNER_BY_KEY.get(key)?.dimension ?? "attitude",
    }))
    .sort((left, right) => dimensionOrder.indexOf(left.dimension) - dimensionOrder.indexOf(right.dimension))[0];
  return selected
    ? renderCharacterEventManner(selected.key, stableNumber(`${event.id}|${selected.key}|${selected.index}`))
    : "";
};

const REDUNDANT_SUCCESS_OUTCOMES = new Set<CharacterEventOutcomeKey>([
  "completed",
  "improved",
  "restored",
  "stabilized",
  "cleaned",
  "organized",
]);

const renderTemplate = (
  segments: CharacterExperienceSegment[],
  event: CharacterEventRecord,
  template: string,
) => {
  const objects = new Map(characterEventObjectReferences(event.skeleton).map((object) => [object.eventRole, object] as const));
  const participant = event.skeleton.participantReferences[0] ?? null;
  let cursor = 0;
  for (const match of template.matchAll(/\{([a-z_]+)\}/g)) {
    appendText(segments, template.slice(cursor, match.index));
    const token = match[1]!;
    if (token === "participant") {
      if (!participant) throw new Error(`人物经历 ${event.id} 缺少 participant 引用`);
      segments.push({
        kind: "reference",
        text: participant.displayName,
        referenceKey: `character:${participant.characterId}`,
      });
    } else {
      const object = objects.get(token as CharacterEventObjectReference["eventRole"]);
      if (!object) throw new Error(`人物经历 ${event.id} 缺少物件角色 ${token}`);
      const term = objectTerm(object);
      segments.push({ kind: "reference", text: term.text, referenceKey: term.referenceKey });
    }
    cursor = (match.index ?? 0) + match[0].length;
  }
  appendText(segments, template.slice(cursor));
};

/**
 * 冻结的是动作、角色、谓词和结果语义；中文表达可以随渲染器升级。
 * 地点、物件和参与者均保留结构化引用，UI 与模型不从正文反向猜实体。
 */
export const renderCharacterExperienceContextFact = (input: {
  event: CharacterEventRecord;
  targetName: string;
  observedAtWorldTime: string;
}): CharacterExperienceContextFact => {
  const event = input.event;
  const placeReferenceKey = `place:${event.skeleton.place.roomId}`;
  const segments: CharacterExperienceSegment[] = [];
  appendText(segments, `${relativeTimePhrase(event, input.observedAtWorldTime)}，`);
  appendText(segments, `${input.targetName}在`);
  segments.push({ kind: "reference", text: event.skeleton.place.displayName, referenceKey: placeReferenceKey });
  appendText(segments, "，");
  appendText(segments, visibleProcessQualifier(event));

  const action = actionByKey.get(event.skeleton.actionRootKey);
  if (action) {
    const expression = pickVariant(action.expressions, `${event.id}|expression|${CHARACTER_EXPERIENCE_RENDERER_VERSION}`);
    renderTemplate(segments, event, expression);
  } else {
    renderFrozenAction(segments, event);
  }
  appendText(segments, "。");
  if (!REDUNDANT_SUCCESS_OUTCOMES.has(event.skeleton.outcomeKey)) {
    const outcome = action?.outcomePhrases[event.skeleton.outcomeKey];
    const outcomePhrase = outcome?.length
      ? pickVariant(outcome, `${event.id}|outcome|${CHARACTER_EXPERIENCE_RENDERER_VERSION}`)
      : fallbackOutcomePhrase(event.skeleton.actionRootKey, event.skeleton.outcomeKey, event.skeleton.object !== null);
    appendText(segments, `${outcomePhrase}。`);
  }
  const text = segments.map((segment) => segment.text).join("");
  return CharacterExperienceContextFactSchema.parse({
    eventId: event.id,
    text,
    segments,
    referenceKeys: [...new Set([
      placeReferenceKey,
      ...characterEventObjectReferences(event.skeleton).map((object) => objectTerm(object).referenceKey),
      ...event.skeleton.participantReferences.map((participant) => `character:${participant.characterId}`),
    ])],
    semanticFrame: {
      actionRootKey: event.skeleton.actionRootKey,
      occurredAtWorldTime: event.skeleton.occurredAtWorldTime,
      predicateSet: event.skeleton.predicateSet,
      outcomeKey: event.skeleton.outcomeKey,
      objectRoles: characterEventObjectReferences(event.skeleton).map((object) => ({
        referenceKey: objectTerm(object).referenceKey,
        role: object.eventRole,
      })),
      participantRoles: event.skeleton.participantReferences.map((participant) => ({
        referenceKey: `character:${participant.characterId}`,
        role: participant.role,
      })),
    },
  });
};

export const renderCharacterExperienceFact = (input: {
  event: CharacterEventRecord;
  targetName: string;
  observedAtWorldTime: string;
}): string => renderCharacterExperienceContextFact(input).text;

export const renderCharacterExperienceFacts = (input: {
  events: readonly CharacterEventRecord[];
  targetName: string;
  observedAtWorldTime: string;
}): string[] => input.events.map((event) => renderCharacterExperienceFact({
  event,
  targetName: input.targetName,
  observedAtWorldTime: input.observedAtWorldTime,
}));
