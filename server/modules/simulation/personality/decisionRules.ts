import { createHash } from "node:crypto";

import {
  DecisionTendencyKeySchema,
  type DecisionReceipt,
  type DecisionTendencyKey,
} from "../../../../shared/contracts/personality";

const RULES_VERSION = 1;
const tendencyRecord = (values: Array<{ key: DecisionTendencyKey; value: number }>) =>
  Object.fromEntries(DecisionTendencyKeySchema.options.map((key) => [
    key,
    values.find((item) => item.key === key)?.value ?? 50,
  ])) as Record<DecisionTendencyKey, number>;

const sampleFrom = (seed: string) => {
  const value = createHash("sha256").update(seed).digest().readUInt32BE(0);
  return value / 0xffffffff;
};

const deterministicUuid = (seed: string) => {
  const bytes = createHash("sha256").update(seed).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export const decideCharacterRequest = (input: {
  lifeId: string;
  turnId: string;
  actorId: string;
  requestContent: string;
  tendencies: Array<{ key: DecisionTendencyKey; value: number }>;
  mode?: "character_autonomous" | "developer_forced";
}) => {
  const tendencies = tendencyRecord(input.tendencies);
  const mode = input.mode ?? "character_autonomous";
  const urgency = /快|赶紧|立刻|马上|紧急/u.test(input.requestContent) ? 10 : 0;
  const tendencyScore = (
    tendencies.trust * 0.3
    + tendencies.compassion * 0.2
    + tendencies.discipline * 0.3
    + (100 - tendencies.autonomy) * 0.2
  );
  const probability = mode === "developer_forced"
    ? 1
    : Math.min(0.9, Math.max(0.2, (35 + tendencyScore * 0.5 + urgency) / 100));
  const acceptanceSample = sampleFrom(`${input.lifeId}:${input.turnId}:accept_character_request`);
  const accepted = mode === "developer_forced" || acceptanceSample <= probability;
  const acceptanceReceipt: DecisionReceipt = {
    id: deterministicUuid(`${input.lifeId}:${input.turnId}:accept_character_request:receipt`),
    turnId: input.turnId,
    actorId: input.actorId,
    decisionKey: "accept_character_request",
    eligibleOptions: ["accept", "reject"],
    rejectedOptions: [],
    tendencyInputs: tendencies,
    contextModifiers: [
      ...(urgency ? [{ key: "explicit_urgency", value: urgency }] : []),
      ...(mode === "developer_forced" ? [{ key: "developer_forced", value: 1 }] : []),
    ],
    probabilityOrWeights: { accept: probability, reject: 1 - probability },
    randomSample: acceptanceSample,
    selectedOptionKey: accepted ? "accept" : "reject",
    ruleVersion: RULES_VERSION,
  };

  const weights = {
    minimal: Math.max(1, 100 - tendencies.discipline),
    normal: 100,
    focused: Math.max(1, tendencies.discipline + urgency),
    maximum: Math.max(1, tendencies.discipline + urgency - 50),
  };
  const effortSample = sampleFrom(`${input.lifeId}:${input.turnId}:request_effort`);
  const total = Object.values(weights).reduce((sum, value) => sum + value, 0);
  let cursor = effortSample * total;
  let effort: keyof typeof weights = "normal";
  for (const [key, weight] of Object.entries(weights) as Array<[keyof typeof weights, number]>) {
    cursor -= weight;
    if (cursor <= 0) {
      effort = key;
      break;
    }
  }
  const effortReceipt: DecisionReceipt = {
    id: deterministicUuid(`${input.lifeId}:${input.turnId}:request_effort:receipt`),
    turnId: input.turnId,
    actorId: input.actorId,
    decisionKey: "request_effort",
    eligibleOptions: ["minimal", "normal", "focused", "maximum"],
    rejectedOptions: accepted ? [] : [{ optionKey: "all", reasonCodes: ["request_rejected"] }],
    tendencyInputs: tendencies,
    contextModifiers: [
      ...(urgency ? [{ key: "explicit_urgency", value: urgency }] : []),
      ...(mode === "developer_forced" ? [{ key: "developer_forced", value: 1 }] : []),
    ],
    probabilityOrWeights: weights,
    randomSample: effortSample,
    selectedOptionKey: accepted ? effort : null,
    ruleVersion: RULES_VERSION,
  };
  return { accepted, effort, receipts: [acceptanceReceipt, effortReceipt] };
};
