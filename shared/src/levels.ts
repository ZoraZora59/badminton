import { SkillLevel } from './enums';

export interface LevelDef {
  level: SkillLevel;
  /** 排序/平衡用的数值权重（越大越强） */
  weight: number;
  /** 标题，如「初阶」 */
  title: string;
  /** 一句话描述（选水平时必然读到，见设计稿⑩） */
  desc: string;
  /** 是否为默认水平 */
  default?: boolean;
}

/** 中羽业余分级 —— 与高保真设计稿⑩「选择水平·分级说明」逐字对齐 */
export const LEVELS: LevelDef[] = [
  { level: SkillLevel.L1, weight: 1, title: '新手', desc: '刚接触，发球/接发球不稳' },
  { level: SkillLevel.L2, weight: 2, title: '入门', desc: '能连续对拉多拍，规则熟悉', default: true },
  { level: SkillLevel.L3, weight: 3.2, title: '初阶', desc: '会高远球/吊球，有基本步法' },
  { level: SkillLevel.L4, weight: 4.8, title: '进阶', desc: '杀球有质量，能控落点、懂战术' },
  { level: SkillLevel.L5, weight: 6.8, title: '高阶', desc: '攻防转换快，多拍相持强' },
  { level: SkillLevel.L6, weight: 9.2, title: '高手', desc: '球队主力 / 接近专业水平' },
];

export const DEFAULT_LEVEL = SkillLevel.L2;

const WEIGHT_BY_LEVEL: Record<SkillLevel, number> = LEVELS.reduce((acc, l) => {
  acc[l.level] = l.weight;
  return acc;
}, {} as Record<SkillLevel, number>);

/** 水平 → 权重（平衡引擎用，非线性递增拉开中高分段差距） */
export function levelWeight(level: SkillLevel): number {
  return WEIGHT_BY_LEVEL[level] ?? WEIGHT_BY_LEVEL[DEFAULT_LEVEL];
}

/** 结合本场临时微调后的有效实力权重（下限 0.5 防止负值） */
export function playerEffectiveWeight(level: SkillLevel, weightOffset = 0): number {
  const base = levelWeight(level);
  return Math.round(Math.max(0.5, base + weightOffset) * 10) / 10;
}

/**
 * 队伍有效战力（双打按木桶效应对强弱搭档打折，单打等于个人权重）
 * - 同水平搭档（w1 == w2）：等于 w1 + w2
 * - 强弱搭档（hi > lo）：0.8 * hi + 1.2 * lo，体现对手专盯弱点
 */
export function effectiveTeamStrength(weights: number[], singles = false): number {
  if (weights.length === 0) return 0;
  if (singles || weights.length === 1) {
    return Math.round(weights[0] * 10) / 10;
  }
  const hi = Math.max(weights[0], weights[1]);
  const lo = Math.min(weights[0], weights[1]);
  const rest = weights.slice(2).reduce((s, w) => s + w, 0);
  return Math.round((0.8 * hi + 1.2 * lo + rest) * 10) / 10;
}

/** 展示名，如「中羽 L3」 */
export function levelLabel(level: SkillLevel): string {
  return `中羽 ${level}`;
}
