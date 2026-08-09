import { createHash } from "node:crypto";

export class SeededRandom {
  private state: number;

  public constructor(public readonly seed: string) {
    let state = 2166136261;
    for (let index = 0; index < seed.length; index += 1) {
      state ^= seed.charCodeAt(index);
      state = Math.imul(state, 16777619);
    }
    this.state = state >>> 0;
  }

  public next(): number {
    this.state += 0x6d2b79f5;
    let value = this.state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }

  public chance(probability: number): boolean {
    if (probability < 0 || probability > 1) throw new Error(`概率必须在 0..1：${probability}`);
    return this.next() < probability;
  }

  public integer(minimum: number, maximum: number): number {
    if (!Number.isInteger(minimum) || !Number.isInteger(maximum) || maximum < minimum) {
      throw new Error(`非法整数范围：${minimum}..${maximum}`);
    }
    return minimum + Math.floor(this.next() * (maximum - minimum + 1));
  }

  public range(minimum: number, maximum: number): number {
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || maximum < minimum) {
      throw new Error(`非法数值范围：${minimum}..${maximum}`);
    }
    return minimum + this.next() * (maximum - minimum);
  }

  public normal(mean: number, standardDeviation: number): number {
    const first = Math.max(Number.EPSILON, this.next());
    const second = this.next();
    const standardNormal = Math.sqrt(-2 * Math.log(first)) * Math.cos(2 * Math.PI * second);
    return mean + standardNormal * standardDeviation;
  }

  public pick<T>(values: readonly T[]): T {
    if (values.length === 0) throw new Error("不能从空候选中抽样");
    const selected = values[Math.floor(this.next() * values.length)];
    if (selected === undefined) throw new Error("随机候选索引越界");
    return selected;
  }

  public weightedPick<T>(values: readonly { value: T; weight: number }[]): T {
    const candidates = values.filter((entry) => Number.isFinite(entry.weight) && entry.weight > 0);
    const total = candidates.reduce((sum, entry) => sum + entry.weight, 0);
    if (total <= 0) throw new Error("没有正权重候选");
    let cursor = this.next() * total;
    for (const entry of candidates) {
      cursor -= entry.weight;
      if (cursor < 0) return entry.value;
    }
    const last = candidates.at(-1);
    if (!last) throw new Error("没有可用候选");
    return last.value;
  }

  public derive(label: string): SeededRandom {
    return new SeededRandom(`${this.seed}|${label}`);
  }
}

export const stableUuidFromSeed = (seed: string): string => {
  const bytes = createHash("sha256").update(seed).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export const stableSeedFingerprint = (seed: string): string =>
  createHash("sha256").update(seed).digest("hex");
