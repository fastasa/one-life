import { z } from "zod";

import {
  BodyPartDefinitionSchema,
  type BodyCapabilityKey,
  type BodyPartDefinition,
} from "./contracts";

const BOTH_BODY_PLANS = ["female_standard", "male_standard"] as const;
const STANDARD_MEASUREMENTS = ["lengthMm", "widthMm", "thicknessMm", "weightGrams"] as const;

const part = (
  key: string,
  displayName: string,
  parentKey: string | null,
  side: BodyPartDefinition["side"],
  capabilityContributionKeys: BodyCapabilityKey[] = [],
  bodyPlanKeys: BodyPartDefinition["bodyPlanKeys"] = [...BOTH_BODY_PLANS],
  ordinal: number | null = null,
  tissueTags: string[] = ["mixed"],
): BodyPartDefinition =>
  BodyPartDefinitionSchema.parse({
    key,
    displayName,
    parentKey,
    side,
    ordinal,
    tissueTags,
    capabilityContributionKeys,
    measurementSchema: [...STANDARD_MEASUREMENTS],
    bodyPlanKeys,
    catalogVersion: 1,
  });

const makeUpperLimb = (side: "left" | "right") => {
  const label = side === "left" ? "左" : "右";
  const grip = side === "left" ? "left_grip" : "right_grip";
  const prefix = `${side}_`;
  const handKey = `${prefix}hand`;
  return [
    part(`${prefix}upper_limb`, `${label}上肢`, "body", side, [grip, "bimanual_control"]),
    part(`${prefix}upper_arm`, `${label}上臂`, `${prefix}upper_limb`, side, [grip]),
    part(`${prefix}elbow`, `${label}肘`, `${prefix}upper_limb`, side, [grip]),
    part(`${prefix}forearm`, `${label}前臂`, `${prefix}upper_limb`, side, [grip]),
    part(`${prefix}wrist`, `${label}腕`, `${prefix}upper_limb`, side, [grip]),
    part(handKey, `${label}手`, `${prefix}upper_limb`, side, [grip, "bimanual_control"]),
    part(`${prefix}thumb`, `${label}拇指`, handKey, side, [grip], undefined, 1),
    part(`${prefix}index_finger`, `${label}食指`, handKey, side, [grip], undefined, 2),
    part(`${prefix}middle_finger`, `${label}中指`, handKey, side, [grip], undefined, 3),
    part(`${prefix}ring_finger`, `${label}无名指`, handKey, side, [grip], undefined, 4),
    part(`${prefix}little_finger`, `${label}小指`, handKey, side, [grip], undefined, 5),
  ];
};

const makeLowerLimb = (side: "left" | "right") => {
  const label = side === "left" ? "左" : "右";
  const support = side === "left" ? "left_leg_support" : "right_leg_support";
  const prefix = `${side}_`;
  const footKey = `${prefix}foot`;
  return [
    part(`${prefix}lower_limb`, `${label}下肢`, "body", side, [support, "locomotion"]),
    part(`${prefix}thigh`, `${label}大腿`, `${prefix}lower_limb`, side, [support, "locomotion"]),
    part(`${prefix}knee`, `${label}膝`, `${prefix}lower_limb`, side, [support, "locomotion"]),
    part(`${prefix}lower_leg`, `${label}小腿`, `${prefix}lower_limb`, side, [support, "locomotion"]),
    part(`${prefix}ankle`, `${label}踝`, `${prefix}lower_limb`, side, [support, "balance_control"]),
    part(footKey, `${label}脚`, `${prefix}lower_limb`, side, [support, "balance_control", "locomotion"]),
    part(`${prefix}toe_1`, `${label}第一脚趾（大脚趾）`, footKey, side, [support, "balance_control"], undefined, 1),
    part(`${prefix}toe_2`, `${label}第二脚趾`, footKey, side, [support, "balance_control"], undefined, 2),
    part(`${prefix}toe_3`, `${label}第三脚趾`, footKey, side, [support, "balance_control"], undefined, 3),
    part(`${prefix}toe_4`, `${label}第四脚趾`, footKey, side, [support, "balance_control"], undefined, 4),
    part(`${prefix}toe_5`, `${label}第五脚趾（小脚趾）`, footKey, side, [support, "balance_control"], undefined, 5),
  ];
};

export const BODY_PART_DEFINITIONS = [
  part("body", "身体", null, "none", ["consciousness", "circulation"]),
  part("head", "头部", "body", "center", ["consciousness", "vision", "hearing", "speech"]),
  part("scalp", "头皮", "head", "center"),
  part("skull", "颅骨", "head", "center", ["consciousness"], undefined, null, ["bone"]),
  part("brain", "大脑", "head", "center", ["consciousness", "vision", "hearing", "speech", "spinal_control"], undefined, null, ["organ", "nervous"]),
  part("left_eye", "左眼", "head", "left", ["vision"], undefined, null, ["organ", "sensory"]),
  part("right_eye", "右眼", "head", "right", ["vision"], undefined, null, ["organ", "sensory"]),
  part("left_ear", "左耳", "head", "left", ["hearing", "balance_control"], undefined, null, ["organ", "sensory"]),
  part("right_ear", "右耳", "head", "right", ["hearing", "balance_control"], undefined, null, ["organ", "sensory"]),
  part("nose", "鼻", "head", "center", ["respiration"]),
  part("upper_jaw", "上颌", "head", "center", ["speech"], undefined, null, ["bone"]),
  part("lower_jaw", "下颌", "head", "center", ["speech"], undefined, null, ["bone"]),
  part("tongue", "舌", "head", "center", ["speech"], undefined, null, ["muscle", "organ"]),

  part("neck", "颈部", "body", "center", ["respiration", "spinal_control"]),
  part("cervical_spine", "颈椎", "neck", "center", ["spinal_control"], undefined, null, ["bone", "nervous"]),
  part("airway", "气道", "neck", "center", ["respiration", "speech"], undefined, null, ["organ"]),
  part("throat", "咽喉", "neck", "center", ["speech", "respiration"], undefined, null, ["organ"]),

  part("torso", "躯干", "body", "center", ["circulation", "respiration", "spinal_control"]),
  part("rib_cage", "胸廓", "torso", "center", ["respiration"], undefined, null, ["bone"]),
  part("spine", "脊柱", "torso", "center", ["spinal_control", "locomotion"], undefined, null, ["bone", "nervous"]),
  part("left_lung", "左肺", "torso", "left", ["respiration"], undefined, null, ["organ"]),
  part("right_lung", "右肺", "torso", "right", ["respiration"], undefined, null, ["organ"]),
  part("heart", "心脏", "torso", "center", ["circulation"], undefined, null, ["organ"]),
  part("liver", "肝脏", "torso", "center", [], undefined, null, ["organ"]),
  part("stomach", "胃", "torso", "center", [], undefined, null, ["organ"]),
  part("small_intestine", "小肠", "torso", "center", [], undefined, null, ["organ"]),
  part("large_intestine", "大肠", "torso", "center", [], undefined, null, ["organ"]),
  part("left_kidney", "左肾", "torso", "left", [], undefined, null, ["organ"]),
  part("right_kidney", "右肾", "torso", "right", [], undefined, null, ["organ"]),
  part("bladder", "膀胱", "torso", "center", [], undefined, null, ["organ"]),
  part("pelvis", "骨盆", "torso", "center", ["locomotion", "left_leg_support", "right_leg_support"], undefined, null, ["bone"]),

  ...makeUpperLimb("left"),
  ...makeUpperLimb("right"),
  ...makeLowerLimb("left"),
  ...makeLowerLimb("right"),

  part("male_reproductive_system", "男性生殖系统", "body", "center", [], ["male_standard"]),
  part("penis", "阴茎", "male_reproductive_system", "center", [], ["male_standard"], null, ["organ"]),
  part("prostate", "前列腺", "male_reproductive_system", "center", [], ["male_standard"], null, ["organ"]),
  part("left_testicle", "左睾丸", "male_reproductive_system", "left", [], ["male_standard"], null, ["organ"]),
  part("right_testicle", "右睾丸", "male_reproductive_system", "right", [], ["male_standard"], null, ["organ"]),
  part("female_reproductive_system", "女性生殖系统", "body", "center", [], ["female_standard"]),
  part("vulva", "外阴", "female_reproductive_system", "center", [], ["female_standard"], null, ["organ"]),
  part("vagina", "阴道", "female_reproductive_system", "center", [], ["female_standard"], null, ["organ"]),
  part("uterus", "子宫", "female_reproductive_system", "center", [], ["female_standard"], null, ["organ"]),
  part("left_ovary", "左卵巢", "female_reproductive_system", "left", [], ["female_standard"], null, ["organ"]),
  part("right_ovary", "右卵巢", "female_reproductive_system", "right", [], ["female_standard"], null, ["organ"]),
] as const satisfies readonly BodyPartDefinition[];

export type BodyPartKey = (typeof BODY_PART_DEFINITIONS)[number]["key"];

const bodyPartKeySet = new Set<string>(BODY_PART_DEFINITIONS.map((definition) => definition.key));

export const isBodyPartKey = (value: string): value is BodyPartKey => bodyPartKeySet.has(value);

export const BodyPartKeySchema = z
  .string()
  .refine(isBodyPartKey, { message: "未知身体部位键" })
  .transform((value) => value as BodyPartKey);

export const BODY_PART_DEFINITION_BY_KEY = new Map(
  BODY_PART_DEFINITIONS.map((definition) => [definition.key, definition] as const),
);
