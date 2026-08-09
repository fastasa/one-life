import { createHash } from "node:crypto";

import {
  GenerateRoomRequestSchema,
  RoomGenerationReceiptSchema,
  RoomInstanceSchema,
  type AxisAlignedRectangle,
  type GenerateRoomRequest,
  type RoomFinishTier,
  type RoomGenerationReceipt,
  type RoomInstance,
  type RoomSizeLevel,
} from "./roomContracts";
import { buildRoomGeometry } from "./roomGeometry";
import { getRoomTemplate } from "./roomTemplateCatalog";

const GENERATOR_VERSION = 1;

const nominalSideByLevel: Record<RoomSizeLevel, number> = {
  1: 10,
  2: 15,
  3: 20,
  4: 25,
  5: 30,
};

const createSeededRandom = (seed: string) => {
  let state = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    state ^= seed.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }

  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

const randomInteger = (random: () => number, minimum: number, maximum: number) => {
  if (maximum <= minimum) return minimum;
  return minimum + Math.floor(random() * (maximum - minimum + 1));
};

const shuffledSides = (random: () => number) => {
  const sides = ["top", "right", "bottom", "left"] as const;
  const shuffled = [...sides];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const selected = Math.floor(random() * (index + 1));
    const currentValue = shuffled[index];
    const selectedValue = shuffled[selected];
    if (currentValue !== undefined && selectedValue !== undefined) {
      shuffled[index] = selectedValue;
      shuffled[selected] = currentValue;
    }
  }
  return shuffled;
};

const assertParameterWithinTemplateRange = (
  name: string,
  value: number,
  range: readonly [number, number],
) => {
  if (value < range[0] || value > range[1]) {
    throw new Error(`${name}=${value} 超出模板允许范围 ${range[0]}..${range[1]}`);
  }
};

const resolveModuleCount = (regularity: number, complexity: number) => {
  if (regularity === 100 || complexity === 0) return 0;
  const desired = Math.ceil(complexity / 25);
  const regularityLimit = regularity >= 75 ? 1 : regularity >= 40 ? 2 : 4;
  return Math.min(desired, regularityLimit);
};

const createAttachedPart = (
  id: string,
  side: "top" | "right" | "bottom" | "left",
  main: AxisAlignedRectangle,
  nominalSide: number,
  irregularity: number,
  random: () => number,
): AxisAlignedRectangle => {
  const depth = Math.max(
    1,
    Math.round(nominalSide * (0.06 + irregularity * (0.08 + random() * 0.1))),
  );

  if (side === "top" || side === "bottom") {
    const span = Math.min(
      main.widthMeters,
      Math.max(2, Math.round(nominalSide * (0.2 + random() * 0.25))),
    );
    const xMeters = randomInteger(
      random,
      main.xMeters,
      main.xMeters + main.widthMeters - span,
    );
    return {
      id,
      xMeters,
      yMeters: side === "top" ? main.yMeters + main.heightMeters : main.yMeters - depth,
      widthMeters: span,
      heightMeters: depth,
    };
  }

  const span = Math.min(
    main.heightMeters,
    Math.max(2, Math.round(nominalSide * (0.2 + random() * 0.25))),
  );
  const yMeters = randomInteger(
    random,
    main.yMeters,
    main.yMeters + main.heightMeters - span,
  );
  return {
    id,
    xMeters: side === "right" ? main.xMeters + main.widthMeters : main.xMeters - depth,
    yMeters,
    widthMeters: depth,
    heightMeters: span,
  };
};

const generateOrthogonalParts = (request: GenerateRoomRequest): AxisAlignedRectangle[] => {
  const { sizeLevel, regularity, complexity } = request.parameters;
  const nominalSide = nominalSideByLevel[sizeLevel];
  const irregularity = (100 - regularity) / 100;
  const heightReduction =
    regularity === 100 ? 0 : Math.max(1, Math.round(nominalSide * irregularity * 0.25));
  const main: AxisAlignedRectangle = {
    id: "main",
    xMeters: 0,
    yMeters: 0,
    widthMeters: nominalSide,
    heightMeters: nominalSide - heightReduction,
  };

  const random = createSeededRandom(
    `${request.templateKey}|${request.seed}|${JSON.stringify(request.parameters)}|${GENERATOR_VERSION}`,
  );
  const moduleCount = resolveModuleCount(regularity, complexity);
  const sides = shuffledSides(random);
  const parts: AxisAlignedRectangle[] = [main];
  const maximumArea = nominalSide * nominalSide * 1.3;
  let currentArea = main.widthMeters * main.heightMeters;

  for (let index = 0; index < moduleCount; index += 1) {
    const side = sides[index];
    if (!side) break;
    const candidate = createAttachedPart(
      `module_${index + 1}`,
      side,
      main,
      nominalSide,
      irregularity,
      random,
    );
    const candidateArea = candidate.widthMeters * candidate.heightMeters;
    if (currentArea + candidateArea <= maximumArea) {
      parts.push(candidate);
      currentArea += candidateArea;
    }
  }

  return parts;
};

const resolveFinishTier = (luxury: number): RoomFinishTier => {
  if (luxury < 20) return "bare";
  if (luxury < 40) return "simple";
  if (luxury < 60) return "comfortable";
  if (luxury < 80) return "luxurious";
  return "opulent";
};

export type GeneratedRoom = {
  room: RoomInstance;
  receipt: RoomGenerationReceipt;
};

export const generateRoom = (input: unknown): GeneratedRoom => {
  const request = GenerateRoomRequestSchema.parse(input);
  const template = getRoomTemplate(request.templateKey);
  const warnings: string[] = [];

  assertParameterWithinTemplateRange(
    "sizeLevel",
    request.parameters.sizeLevel,
    template.allowedRanges.sizeLevel,
  );
  assertParameterWithinTemplateRange(
    "regularity",
    request.parameters.regularity,
    template.allowedRanges.regularity,
  );
  assertParameterWithinTemplateRange(
    "complexity",
    request.parameters.complexity,
    template.allowedRanges.complexity,
  );
  assertParameterWithinTemplateRange(
    "luxury",
    request.parameters.luxury,
    template.allowedRanges.luxury,
  );

  if (request.parameters.regularity === 100 && request.parameters.complexity > 0) {
    warnings.push("规整度为 100，第一版外轮廓复杂度不会生效");
  }

  const geometry = buildRoomGeometry(generateOrthogonalParts(request));
  const nominalArea = nominalSideByLevel[request.parameters.sizeLevel] ** 2;
  const minimumArea = nominalArea * 0.7;
  const maximumArea = nominalArea * 1.3;
  if (geometry.areaSquareMeters < minimumArea || geometry.areaSquareMeters > maximumArea) {
    throw new Error(
      `生成房间面积 ${geometry.areaSquareMeters}㎡ 超出大小等级允许范围 ${minimumArea}..${maximumArea}㎡`,
    );
  }

  const room = RoomInstanceSchema.parse({
    id: request.id,
    templateKey: template.key,
    templateVersion: template.templateVersion,
    generatorKey: template.generatorKey,
    generatorVersion: GENERATOR_VERSION,
    parameters: request.parameters,
    seed: request.seed,
    geometry,
    finishTier: resolveFinishTier(request.parameters.luxury),
  });

  const resultHash = createHash("sha256").update(JSON.stringify(room)).digest("hex");
  const receipt = RoomGenerationReceiptSchema.parse({
    roomId: room.id,
    templateKey: room.templateKey,
    templateVersion: room.templateVersion,
    generatorKey: room.generatorKey,
    generatorVersion: room.generatorVersion,
    parameters: room.parameters,
    seed: room.seed,
    resultHash,
    warnings,
  });

  return { room, receipt };
};
