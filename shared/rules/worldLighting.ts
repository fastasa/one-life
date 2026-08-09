import { z } from "zod";

export const WORLD_LIGHTING_RULES_VERSION = 1;
export const WORLD_SOLAR_TIME_ZONE_OFFSET_MINUTES = 8 * 60;

export const WorldLightingPhaseSchema = z.enum(["night", "dawn", "day", "dusk"]);

export const WorldLightingProjectionSchema = z.object({
  rulesVersion: z.literal(WORLD_LIGHTING_RULES_VERSION),
  solarTimeZoneOffsetMinutes: z.number().int(),
  timeOfDayMinutes: z.number().min(0).lt(1_440),
  phase: WorldLightingPhaseSchema,
  sunVisible: z.boolean(),
  sunAzimuthDegrees: z.number().min(0).lt(360),
  sunElevationDegrees: z.number().min(-90).max(90),
  ambientColor: z.string().regex(/^#[0-9A-F]{6}$/u),
  directionalColor: z.string().regex(/^#[0-9A-F]{6}$/u),
  directionalEnergy: z.number().min(0).max(2),
  shadowDirection: z.object({
    x: z.number().min(-1).max(1),
    y: z.number().min(-1).max(1),
  }),
  shadowLengthMeters: z.number().min(0).max(8),
});

export type WorldLightingProjection = z.infer<typeof WorldLightingProjectionSchema>;

type Rgb = readonly [number, number, number];

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const smoothstep = (edge0: number, edge1: number, value: number) => {
  const ratio = clamp01((value - edge0) / (edge1 - edge0));
  return ratio * ratio * (3 - 2 * ratio);
};
const mix = (from: number, to: number, ratio: number) => from + (to - from) * clamp01(ratio);
const mixRgb = (from: Rgb, to: Rgb, ratio: number): Rgb => [
  mix(from[0], to[0], ratio),
  mix(from[1], to[1], ratio),
  mix(from[2], to[2], ratio),
];
const rgbToHex = (rgb: Rgb) => `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("").toUpperCase()}`;

const NIGHT_AMBIENT: Rgb = [52, 64, 70];
const DAWN_AMBIENT: Rgb = [112, 100, 79];
const DAY_AMBIENT: Rgb = [150, 158, 134];
const DUSK_AMBIENT: Rgb = [95, 77, 73];
const LOW_SUN: Rgb = [255, 174, 103];
const HIGH_SUN: Rgb = [255, 244, 211];
const NIGHT_DIRECTIONAL: Rgb = [120, 145, 164];

const localTimeOfDayMinutes = (worldTime: string, offsetMinutes: number) => {
  const milliseconds = new Date(worldTime).getTime();
  if (!Number.isFinite(milliseconds)) throw new Error("世界时间不是有效的 ISO 时间");
  const utcMinutes = Math.floor(milliseconds / 60_000);
  return ((utcMinutes + offsetMinutes) % 1_440 + 1_440) % 1_440;
};

export const projectWorldLighting = (
  worldTime: string,
  solarTimeZoneOffsetMinutes = WORLD_SOLAR_TIME_ZONE_OFFSET_MINUTES,
): WorldLightingProjection => {
  const minutes = localTimeOfDayMinutes(worldTime, solarTimeZoneOffsetMinutes);
  const sunrise = 6 * 60;
  const sunset = 18 * 60;
  const daylightRatio = clamp01((minutes - sunrise) / (sunset - sunrise));
  const daylightHeight = Math.sin(daylightRatio * Math.PI);
  const sunVisible = minutes >= sunrise && minutes <= sunset;
  const sunAzimuthDegrees = sunVisible ? 90 + 180 * daylightRatio : 0;
  const sunElevationDegrees = sunVisible ? 68 * daylightHeight : -12;

  let phase: WorldLightingProjection["phase"] = "night";
  let ambient: Rgb = NIGHT_AMBIENT;
  if (minutes >= 5 * 60 && minutes < 7 * 60) {
    phase = "dawn";
    const dawnRatio = smoothstep(5 * 60, 7 * 60, minutes);
    ambient = minutes < sunrise
      ? mixRgb(NIGHT_AMBIENT, DAWN_AMBIENT, dawnRatio * 2)
      : mixRgb(DAWN_AMBIENT, DAY_AMBIENT, (dawnRatio - 0.5) * 2);
  } else if (minutes >= 7 * 60 && minutes < 17 * 60) {
    phase = "day";
    ambient = DAY_AMBIENT;
  } else if (minutes >= 17 * 60 && minutes < 19.5 * 60) {
    phase = "dusk";
    const duskRatio = smoothstep(17 * 60, 19.5 * 60, minutes);
    ambient = duskRatio < 0.45
      ? mixRgb(DAY_AMBIENT, DUSK_AMBIENT, duskRatio / 0.45)
      : mixRgb(DUSK_AMBIENT, NIGHT_AMBIENT, (duskRatio - 0.45) / 0.55);
  }

  const lowSunRatio = sunVisible ? Math.pow(1 - daylightHeight, 0.7) : 1;
  const directional = sunVisible ? mixRgb(HIGH_SUN, LOW_SUN, lowSunRatio) : NIGHT_DIRECTIONAL;
  const azimuthRadians = sunAzimuthDegrees * Math.PI / 180;
  const shadowDirection = sunVisible
    ? { x: -Math.sin(azimuthRadians), y: -Math.cos(azimuthRadians) }
    : { x: 0, y: 0 };
  const shadowLengthMeters = sunVisible ? mix(3.8, 0.55, Math.pow(daylightHeight, 0.55)) : 0;

  return WorldLightingProjectionSchema.parse({
    rulesVersion: WORLD_LIGHTING_RULES_VERSION,
    solarTimeZoneOffsetMinutes,
    timeOfDayMinutes: minutes,
    phase,
    sunVisible,
    sunAzimuthDegrees,
    sunElevationDegrees,
    ambientColor: rgbToHex(ambient),
    directionalColor: rgbToHex(directional),
    directionalEnergy: sunVisible ? mix(0.24, 0.48, daylightHeight) : 0,
    shadowDirection,
    shadowLengthMeters,
  });
};
