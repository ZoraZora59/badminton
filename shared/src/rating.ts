import { SkillLevel } from './enums';
import { DEFAULT_LEVEL, levelWeight } from './levels';

export const RATING_ORIGIN = 750;
export const RATING_PER_WEIGHT = 150;
export const RATING_MIN = 400;
export const RATING_MAX = 3000;
export const RATING_CONFIDENCE_GAMES = 4;

/**
 * 各中羽分级在同级内允许浮动的最大半宽（严格互不重叠，相邻档间净间隔 >= 0.2）
 * L1: [0.6, 1.4], L2: [1.6, 2.4], L3: [2.7, 3.7], L4: [4.1, 5.5], L5: [5.9, 7.7], L6: [8.1, 10.3]
 */
export const LEVEL_WEIGHT_HALF_SPAN: Record<SkillLevel, number> = {
  [SkillLevel.L1]: 0.4,
  [SkillLevel.L2]: 0.4,
  [SkillLevel.L3]: 0.5,
  [SkillLevel.L4]: 0.7,
  [SkillLevel.L5]: 0.9,
  [SkillLevel.L6]: 1.1,
};

/** 某分级对应的天梯起步锚点分（L1=900 .. L6=2130） */
export function levelBaseRating(level: SkillLevel): number {
  return Math.round(RATING_ORIGIN + RATING_PER_WEIGHT * levelWeight(level));
}

/** 展示用天梯分：尚无历史分时按当前水平锚点分展示 */
export function displayUserRating(level: SkillLevel, rating?: number | null): number {
  return rating != null && Number.isFinite(rating) ? Math.round(rating) : levelBaseRating(level);
}

/** 队伍有效天梯分（单打取个人；双打按 0.4*hi + 0.6*lo 对齐木桶效应，与 effectiveTeamStrength/2 同口径） */
export function teamEffectiveRating(ratings: number[], singles = false): number {
  if (ratings.length === 0) return 0;
  if (singles || ratings.length === 1) {
    return ratings[0];
  }
  const hi = Math.max(ratings[0], ratings[1]);
  const lo = Math.min(ratings[0], ratings[1]);
  return 0.4 * hi + 0.6 * lo;
}

/**
 * 同级内基于天梯分的权重微调偏移（严格限制在 [-halfSpan, +halfSpan]，绝不跨级反转）
 */
export function ladderWeightOffset(level: SkillLevel, rating?: number | null, ratedGames = 0): number {
  if (rating == null || !Number.isFinite(rating) || ratedGames <= 0) return 0;
  const halfSpan = LEVEL_WEIGHT_HALF_SPAN[level] ?? LEVEL_WEIGHT_HALF_SPAN[DEFAULT_LEVEL];
  const confidence = Math.min(1, ratedGames / RATING_CONFIDENCE_GAMES);
  const scale = halfSpan * RATING_PER_WEIGHT;
  const raw = halfSpan * confidence * Math.tanh((rating - levelBaseRating(level)) / scale);
  const clamped = Math.max(-halfSpan, Math.min(halfSpan, raw));
  return Math.round(clamped * 100) / 100;
}

/** 同级内结合天梯分微调后的有效权重（保留两位小数供引擎排序/平衡） */
export function ladderEffectiveWeight(level: SkillLevel, rating?: number | null, ratedGames = 0): number {
  return Math.round((levelWeight(level) + ladderWeightOffset(level, rating, ratedGames)) * 100) / 100;
}
