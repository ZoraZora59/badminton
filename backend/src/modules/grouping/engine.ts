import {
  type BalanceStyle,
  effectiveTeamStrength,
  Gender,
  GroupMode,
  PlayType,
  RotationKind,
} from '@badminton/shared';

/**
 * 分组引擎（纯函数、可注入 seed、确定性）
 *
 * 优先级（与 docs/engine-eval 验收口径一致）：
 *   1. 出场/轮空均衡（PrefixFair 逐轮前缀公平：任意轮结束轮空差 ≤ 1；动态重排可选 prioritizeLate 优先照顾迟到球友）
 *   2. 体力节奏（连打不超过下界 ceil(N/B)-1 再 +1，能避开则不连休）
 *   3. 搭档/对手/同场去重（先不重现整场对阵，再保固搭，再摊薄重复搭档与对手）
 *   4. 混双约束（双打开启时，男女不等由轮空决定的下界最小违例 + 同性搭档在同性别球友间均摊；UNKNOWN 作通配兜底）
 *   5. 分层/实力均衡（BALANCED 默认 TIERED 同水平同场优先；MIXED_ALL 全场强弱配；MEXICANO 按 standings 锁场地）
 */

// ============ 引擎输入/输出 ============
export interface EnginePlayer {
  id: number;
  weight: number;
  gender: Gender;
}

export interface EngineSettings {
  playType: PlayType;
  mode: GroupMode;
  rotation?: RotationKind;
  courtCount: number;
  rounds: number;
  mixedDoubles?: boolean;
  balanceStyle?: BalanceStyle;
  lockedPairs?: [number, number][];
  prioritizeLate?: boolean;
  seed?: number;
  /** 墨式用：参赛者当前积分（live 重排传真实积分；preview 缺省按轮换） */
  standings?: Record<number, number>;
}

export interface EngineTeam {
  ids: number[];
  strength: number;
}

export interface EngineMatch {
  courtNo: number;
  teamA: EngineTeam;
  teamB: EngineTeam;
  strengthGap: number;
}

export interface EngineRound {
  index: number;
  matches: EngineMatch[];
  byes: number[];
}

export interface EngineMetrics {
  totalMatches: number;
  rounds: number;
  appearancesMin: number;
  appearancesMax: number;
  byePerRound: number;
  repeatPartnerPairs: number;
  repeatOpponentPairs: number;
  mixedViolations: number;
  maxConsecutivePlays: number;
  sameMatchupRepeats: number;
  maxPartnerCount: number;
  maxOpponentCount: number;
  avgStrengthGap: number;
}

export interface EngineSchedule {
  rounds: EngineRound[];
  metrics: EngineMetrics;
}

export interface Weights {
  partner: number;
  opponent: number;
  matchup: number;
  four: number;
  mixed: number;
  mixShare: number;
  gap: number;
  gapKnee: number;
  gapQuad: number;
  spread: number;
  streak: number;
  streakSecond: number;
  streakOver: number;
  tally: number;
  consecBye: number;
  coplay: number;
  adjOpponent: number;
  adjPartner: number;
  adjFour: number;
}

export type QualityTerm = 'gap' | 'repeat' | 'fatigue';

export interface EngineTuning {
  weights?: Partial<Weights>;
  qualityOff?: QualityTerm[];
}

/** 增量排兵历史状态（供重排剩余轮次 / 追加下一轮衔接） */
export interface ScheduleHistory {
  /** 每个原始 player.id 已出场次数 */
  playedCount: Record<number, number>;
  /** 每个原始 player.id 已轮空次数 */
  byeCount: Record<number, number>;
  /** 上一轮结束时的连续上场轮数 */
  streak: Record<number, number>;
  /** 上一轮刚轮空的 player.id 列表 */
  lastByes: number[];
  /** 历史搭档计数："min-max" -> count */
  partnerCount: Record<string, number>;
  /** 历史对手计数："min-max" -> count */
  opponentCount: Record<string, number>;
  /** 历史同场 4 人组合："a-b-c-d" -> count */
  fourCount: Record<string, number>;
  /** 历史完全相同对阵规范键 -> count */
  matchupCount: Record<string, number>;
  /** 历史混双违例次数（按人头均摊） */
  mixedViolCount: Record<number, number>;
  /** 上一轮各场阵容，用于轮次邻接检查 */
  prevRoundMatchups: Array<{ teams: [number[], number[]] }>;
}

// ============ 确定性 PRNG 与键编码 ============
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

function pairIdx(a: number, b: number, n: number): number {
  return a < b ? a * n + b : b * n + a;
}

function extPairKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

function fourKeySorted(ids: number[]): string {
  return [...ids].sort((x, y) => x - y).join('-');
}

function teamKeySorted(ids: number[]): string {
  return [...ids].sort((x, y) => x - y).join(',');
}

function matchupKey(teamA: number[], teamB: number[]): string {
  const ka = teamKeySorted(teamA);
  const kb = teamKeySorted(teamB);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

function tri(c: number): number {
  return (c * (c + 1)) / 2;
}

function isMale(g: Gender): boolean {
  return g === Gender.MALE;
}

function isFemale(g: Gender): boolean {
  return g === Gender.FEMALE;
}

function isSameSexViolation(g1: Gender, g2: Gender): boolean {
  return (isMale(g1) && isMale(g2)) || (isFemale(g1) && isFemale(g2));
}

function minMixedViolationsForCounts(nM: number, nF: number, nU: number): number {
  return Math.floor(Math.max(0, Math.abs(nM - nF) - nU) / 2);
}

// ============ 权重与体力策略 ============
const LOCKED_PAIR_PENALTY = 200000;

function baseWeightsFor(
  teamSize: number,
  mode: GroupMode,
  rotation: RotationKind | undefined,
  wantMixed: boolean,
  balanceStyle: BalanceStyle,
  activeCourts: number,
  rounds: number,
): Weights {
  const isSocial = mode === GroupMode.ROTATION && rotation === RotationKind.AMERICANO;
  const common = {
    streak: 10,
    streakSecond: 50,
    streakOver: 250,
    tally: 100,
    consecBye: 150,
    coplay: 1,
    adjOpponent: 24,
    adjPartner: 70,
    adjFour: 45,
  };
  const gap = isSocial
    ? { gap: 2, gapKnee: 3, gapQuad: 24 }
    : { gap: 10, gapKnee: 1.5, gapQuad: 20 };

  if (teamSize === 1) {
    const spreadSingle = mode === GroupMode.BALANCED && balanceStyle === 'TIERED' && activeCourts > 1 ? 5 : 0;
    return {
      ...common,
      ...gap,
      partner: 0,
      opponent: isSocial ? 65 : 100,
      matchup: 140,
      four: 0,
      mixed: 0,
      mixShare: 0,
      spread: spreadSingle,
    };
  }

  const tieredSpread =
    mode === GroupMode.BALANCED && balanceStyle === 'TIERED' && activeCourts > 1 ? 5 : mode === GroupMode.BALANCED ? 2 : 0;
  const partnerW = 70;
  const mixedW = wantMixed ? Math.max(20000, partnerW * (rounds * rounds + rounds) * 4 + 5000) : 0;

  return {
    ...common,
    ...gap,
    partner: partnerW,
    opponent: 26,
    matchup: 160,
    four: 30,
    mixed: mixedW,
    mixShare: wantMixed ? 50 : 0,
    spread: tieredSpread,
  };
}

function streakStepCost(w: Weights, s: number, lb: number): number {
  if (s < lb) return 0;
  if (s === lb) return w.streak;
  if (s === lb + 1) return w.streak + w.streakSecond;
  return w.streak + w.streakSecond + w.streakOver;
}

function gapPenalty(w: Weights, gap: number, doublesCliff: boolean): number {
  const over = Math.max(0, gap - w.gapKnee);
  const cliff = doublesCliff && gap > 2.8 ? 140 * (gap - 2.4) * (gap - 2.4) : 0;
  return w.gap * gap + w.gapQuad * over * over + cliff;
}

// ============ PrefixFair（含起始不平衡修正，支持迟到优先） ============
class PrefixFair {
  readonly cum: Int16Array;
  private readonly lo: Int16Array;
  private readonly hi: Int16Array;
  constructor(
    N: number,
    private readonly R: number,
    B: number,
    isRest: (p: number, r: number) => boolean,
  ) {
    this.cum = new Int16Array(N * R);
    this.lo = new Int16Array(R);
    this.hi = new Int16Array(R);
    for (let k = 0; k < R; k++) {
      this.lo[k] = Math.floor(((k + 1) * B) / N);
      this.hi[k] = Math.ceil(((k + 1) * B) / N);
    }
    for (let p = 0; p < N; p++) {
      let c = 0;
      for (let k = 0; k < R; k++) {
        if (isRest(p, k)) c++;
        this.cum[p * R + k] = c;
      }
    }
  }
  swapOk(p: number, q: number, r1: number, r2: number): boolean {
    const a = Math.min(r1, r2);
    const b = Math.max(r1, r2);
    const dp = r1 < r2 ? -1 : 1;
    const R = this.R;
    for (let k = a; k < b; k++) {
      const cp = this.cum[p * R + k] + dp;
      const cq = this.cum[q * R + k] - dp;
      if (cp < this.lo[k] || cp > this.hi[k] || cq < this.lo[k] || cq > this.hi[k]) return false;
    }
    return true;
  }
  applySwap(p: number, q: number, r1: number, r2: number): void {
    const a = Math.min(r1, r2);
    const b = Math.max(r1, r2);
    const dp = r1 < r2 ? -1 : 1;
    const R = this.R;
    for (let k = a; k < b; k++) {
      this.cum[p * R + k] += dp;
      this.cum[q * R + k] -= dp;
    }
  }
}

// ============ 从已打/已锁定轮次构建增量历史 ============
export function buildHistoryFromRounds(
  players: EnginePlayer[],
  fixedRounds: EngineRound[],
): ScheduleHistory {
  const playedCount: Record<number, number> = {};
  const byeCount: Record<number, number> = {};
  const streak: Record<number, number> = {};
  const mixedViolCount: Record<number, number> = {};
  const partnerCount: Record<string, number> = {};
  const opponentCount: Record<string, number> = {};
  const fourCount: Record<string, number> = {};
  const matchupCount: Record<string, number> = {};
  let lastByes: number[] = [];
  let prevRoundMatchups: Array<{ teams: [number[], number[]] }> = [];

  const gMap = new Map<number, Gender>(players.map((p) => [p.id, p.gender]));
  for (const p of players) {
    playedCount[p.id] = 0;
    byeCount[p.id] = 0;
    streak[p.id] = 0;
    mixedViolCount[p.id] = 0;
  }

  for (const round of fixedRounds) {
    const activeSet = new Set<number>();
    const curMatchups: Array<{ teams: [number[], number[]] }> = [];

    for (const m of round.matches) {
      const a = m.teamA.ids;
      const b = m.teamB.ids;
      curMatchups.push({ teams: [[...a], [...b]] });

      for (const id of a) {
        activeSet.add(id);
        playedCount[id] = (playedCount[id] ?? 0) + 1;
      }
      for (const id of b) {
        activeSet.add(id);
        playedCount[id] = (playedCount[id] ?? 0) + 1;
      }

      if (a.length === 2) {
        const pk = extPairKey(a[0], a[1]);
        partnerCount[pk] = (partnerCount[pk] ?? 0) + 1;
        const g0 = gMap.get(a[0]) ?? Gender.UNKNOWN;
        const g1 = gMap.get(a[1]) ?? Gender.UNKNOWN;
        if (isSameSexViolation(g0, g1)) {
          mixedViolCount[a[0]] = (mixedViolCount[a[0]] ?? 0) + 1;
          mixedViolCount[a[1]] = (mixedViolCount[a[1]] ?? 0) + 1;
        }
      }
      if (b.length === 2) {
        const pk = extPairKey(b[0], b[1]);
        partnerCount[pk] = (partnerCount[pk] ?? 0) + 1;
        const g0 = gMap.get(b[0]) ?? Gender.UNKNOWN;
        const g1 = gMap.get(b[1]) ?? Gender.UNKNOWN;
        if (isSameSexViolation(g0, g1)) {
          mixedViolCount[b[0]] = (mixedViolCount[b[0]] ?? 0) + 1;
          mixedViolCount[b[1]] = (mixedViolCount[b[1]] ?? 0) + 1;
        }
      }

      for (const pa of a) {
        for (const pb of b) {
          const ok = extPairKey(pa, pb);
          opponentCount[ok] = (opponentCount[ok] ?? 0) + 1;
        }
      }

      const all = [...a, ...b];
      if (all.length === 4) {
        const fk = fourKeySorted(all);
        fourCount[fk] = (fourCount[fk] ?? 0) + 1;
      }
      const mk = matchupKey(a, b);
      matchupCount[mk] = (matchupCount[mk] ?? 0) + 1;
    }

    const byeSet = new Set(round.byes);
    for (const p of players) {
      if (activeSet.has(p.id)) {
        streak[p.id] = (streak[p.id] ?? 0) + 1;
      } else {
        streak[p.id] = 0;
        if (byeSet.has(p.id)) {
          byeCount[p.id] = (byeCount[p.id] ?? 0) + 1;
        }
      }
    }
    lastByes = [...round.byes];
    prevRoundMatchups = curMatchups;
  }

  return {
    playedCount,
    byeCount,
    streak,
    lastByes,
    partnerCount,
    opponentCount,
    fourCount,
    matchupCount,
    mixedViolCount,
    prevRoundMatchups,
  };
}

// ============ 内部紧凑工作表示 ============
interface InternalMatch {
  teamA: number[];
  teamB: number[];
}

interface InternalRound {
  matches: InternalMatch[];
  byes: number[];
}

interface Context {
  N: number;
  R: number;
  teamSize: number;
  perCourt: number;
  activeCourts: number;
  activeSlots: number;
  byeCount: number;
  mode: GroupMode;
  rotation?: RotationKind;
  hasStandings: boolean;
  wantMixed: boolean;
  balanceStyle: BalanceStyle;
  prioritizeLate: boolean;
  hasExternalHistory: boolean;
  lbStreak: number;
  weights: number[]; // player index 0..N-1 -> skill weight
  rating: number[]; // player index 0..N-1 -> standings or skill weight (for Mexicano)
  normRating: number[]; // 归一化到 [1, 6] 的积分（墨式场内配对算实力差用）
  genders: Gender[];
  partnerLock: Int32Array; // partnerLock[p] = q or -1
  basePlayed: Int32Array;
  baseByes: Int32Array;
  baseStreak: Int32Array;
  baseLastBye: Uint8Array;
  baseMixViol: Int32Array;
  basePartner: Map<number, number>;
  baseOpponent: Map<number, number>;
  baseFour: Map<string, number>;
  baseMatchup: Map<string, number>;
  prevRoundMatchups: Array<{ teams: [number[], number[]] }>;
  extIds: number[];
}

function buildContext(
  inputPlayers: EnginePlayer[],
  settings: EngineSettings,
  history?: ScheduleHistory,
  tuning?: EngineTuning,
): { ctx: Context; baseWeights: Weights; qualityOff: ReadonlySet<QualityTerm> } {
  const N = inputPlayers.length;
  const teamSize = settings.playType === PlayType.DOUBLES ? 2 : 1;
  const perCourt = teamSize * 2;
  const courtCount = Math.floor(settings.courtCount);
  const activeCourts = Math.min(Math.max(0, courtCount), Math.floor(N / perCourt));
  const activeSlots = activeCourts * perCourt;
  const byeCount = N - activeSlots;
  const R = Math.max(0, Math.floor(settings.rounds));
  const wantMixed = Boolean(settings.mixedDoubles && teamSize === 2);
  const balanceStyle: BalanceStyle = settings.balanceStyle ?? 'TIERED';

  const idToIdx = new Map<number, number>();
  inputPlayers.forEach((p, idx) => idToIdx.set(p.id, idx));

  const weightsArr = inputPlayers.map((p) => p.weight);
  let ratingArr = [...weightsArr];
  let normRatingArr = [...weightsArr];
  let hasStandings = false;

  if (settings.standings) {
    const known = inputPlayers
      .map((p) => settings.standings![p.id])
      .filter((v): v is number => v != null && Number.isFinite(v));
    if (known.length > 0) {
      hasStandings = true;
      const sorted = [...known].sort((a, b) => a - b);
      const median =
        sorted.length % 2
          ? sorted[(sorted.length - 1) / 2]
          : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
      ratingArr = inputPlayers.map((p) => settings.standings![p.id] ?? median);
      const minR = Math.min(...ratingArr);
      const maxR = Math.max(...ratingArr);
      normRatingArr = ratingArr.map((v) => (maxR === minR ? 3.5 : 1 + (5 * (v - minR)) / (maxR - minR)));
    }
  }

  const partnerLock = new Int32Array(N).fill(-1);
  if (teamSize === 2 && settings.lockedPairs?.length) {
    for (const [extA, extB] of settings.lockedPairs) {
      const a = idToIdx.get(extA);
      const b = idToIdx.get(extB);
      if (a == null || b == null || a === b) continue;
      if (partnerLock[a] !== -1 || partnerLock[b] !== -1) continue;
      partnerLock[a] = b;
      partnerLock[b] = a;
    }
  }

  const basePlayed = new Int32Array(N);
  const baseByes = new Int32Array(N);
  const baseStreak = new Int32Array(N);
  const baseLastBye = new Uint8Array(N);
  const baseMixViol = new Int32Array(N);
  const basePartner = new Map<number, number>();
  const baseOpponent = new Map<number, number>();
  const baseFour = new Map<string, number>();
  const baseMatchup = new Map<string, number>();
  const prevRoundMatchups: Array<{ teams: [number[], number[]] }> = [];

  if (history) {
    const lastByeSet = new Set(history.lastByes);
    inputPlayers.forEach((p, i) => {
      basePlayed[i] = history.playedCount[p.id] ?? 0;
      baseByes[i] = history.byeCount[p.id] ?? 0;
      baseStreak[i] = history.streak[p.id] ?? 0;
      baseLastBye[i] = lastByeSet.has(p.id) ? 1 : 0;
      baseMixViol[i] = history.mixedViolCount[p.id] ?? 0;
    });
    for (const [k, v] of Object.entries(history.partnerCount)) {
      const [sa, sb] = k.split('-').map(Number);
      const ia = idToIdx.get(sa);
      const ib = idToIdx.get(sb);
      if (ia != null && ib != null && ia !== ib && v > 0) {
        basePartner.set(pairIdx(ia, ib, N), v);
      }
    }
    for (const [k, v] of Object.entries(history.opponentCount)) {
      const [sa, sb] = k.split('-').map(Number);
      const ia = idToIdx.get(sa);
      const ib = idToIdx.get(sb);
      if (ia != null && ib != null && ia !== ib && v > 0) {
        baseOpponent.set(pairIdx(ia, ib, N), v);
      }
    }
    for (const [k, v] of Object.entries(history.fourCount)) {
      const mapped = k
        .split('-')
        .map((s) => idToIdx.get(Number(s)))
        .filter((x): x is number => x != null);
      if (mapped.length === 4 && v > 0) {
        baseFour.set(fourKeySorted(mapped), v);
      }
    }
    for (const [k, v] of Object.entries(history.matchupCount)) {
      const [ta, tb] = k.split('|');
      if (!ta || !tb || v <= 0) continue;
      const ma = ta
        .split(',')
        .map((s) => idToIdx.get(Number(s)))
        .filter((x): x is number => x != null);
      const mb = tb
        .split(',')
        .map((s) => idToIdx.get(Number(s)))
        .filter((x): x is number => x != null);
      if (ma.length === teamSize && mb.length === teamSize) {
        baseMatchup.set(matchupKey(ma, mb), v);
      }
    }
    for (const pm of history.prevRoundMatchups) {
      const ma = pm.teams[0].map((id) => idToIdx.get(id)).filter((x): x is number => x != null);
      const mb = pm.teams[1].map((id) => idToIdx.get(id)).filter((x): x is number => x != null);
      if (ma.length === teamSize && mb.length === teamSize) {
        prevRoundMatchups.push({ teams: [ma, mb] });
      }
    }
  }

  const lbStreak = byeCount === 0 ? Math.max(1, R) : Math.max(1, Math.ceil(N / byeCount) - 1);
  const rawW = baseWeightsFor(teamSize, settings.mode, settings.rotation, wantMixed, balanceStyle, activeCourts, R);
  const baseWeights: Weights = tuning?.weights ? { ...rawW, ...tuning.weights } : rawW;
  const qualityOff = new Set<QualityTerm>(tuning?.qualityOff ?? []);

  return {
    ctx: {
      N,
      R,
      teamSize,
      perCourt,
      activeCourts,
      activeSlots,
      byeCount,
      mode: settings.mode,
      rotation: settings.rotation,
      hasStandings,
      wantMixed,
      balanceStyle,
      prioritizeLate: Boolean(settings.prioritizeLate),
      hasExternalHistory: Boolean(history),
      lbStreak,
      weights: weightsArr,
      rating: ratingArr,
      normRating: normRatingArr,
      genders: inputPlayers.map((p) => p.gender),
      partnerLock,
      basePlayed,
      baseByes,
      baseStreak,
      baseLastBye,
      baseMixViol,
      basePartner,
      baseOpponent,
      baseFour,
      baseMatchup,
      prevRoundMatchups,
      extIds: inputPlayers.map((p) => p.id),
    },
    baseWeights,
    qualityOff,
  };
}

// ============ 权威单入口赛程评估器（Metrics + Quality + Cost）============
interface EvalResult {
  metrics: EngineMetrics;
  maxGap: number;
  overGapCount: number;
  streakOverEvents: number;
  consecByeEvents: number;
  lockedPairBreaks: number;
  mixViolFairnessPenalty: number;
  unscaledCost: number;
}

function matchStrengthGap(ctx: Context, a: number[], b: number[]): number {
  const sA = effectiveTeamStrength(
    a.map((i) => ctx.weights[i]),
    ctx.teamSize === 1,
  );
  const sB = effectiveTeamStrength(
    b.map((i) => ctx.weights[i]),
    ctx.teamSize === 1,
  );
  return round1(Math.abs(sA - sB));
}

function matchScoreGap(ctx: Context, a: number[], b: number[]): number {
  const useStandings = ctx.mode === GroupMode.ROTATION && ctx.rotation === RotationKind.MEXICANO && ctx.hasStandings;
  const vec = useStandings ? ctx.normRating : ctx.weights;
  const sA = effectiveTeamStrength(
    a.map((i) => vec[i]),
    ctx.teamSize === 1,
  );
  const sB = effectiveTeamStrength(
    b.map((i) => vec[i]),
    ctx.teamSize === 1,
  );
  return round1(Math.abs(sA - sB));
}

function courtSpreadCost(ctx: Context, ids: number[]): number {
  if (ids.length < 2) return 0;
  let minW = Infinity;
  let maxW = -Infinity;
  for (const id of ids) {
    const w = ctx.weights[id];
    if (w < minW) minW = w;
    if (w > maxW) maxW = w;
  }
  return maxW - minW;
}

function evaluateRounds(ctx: Context, rounds: InternalRound[], w: Weights): EvalResult {
  const { N, basePlayed, baseByes, baseStreak, baseLastBye, baseMixViol } = ctx;
  const played = new Int32Array(basePlayed);
  const byes = new Int32Array(baseByes);
  const streak = new Int32Array(baseStreak);
  const maxStreak = new Int32Array(N);
  const lastBye = new Uint8Array(baseLastBye);
  const mixViol = new Int32Array(baseMixViol);

  const partnerMap = new Map(ctx.basePartner);
  const opponentMap = new Map(ctx.baseOpponent);
  const fourMap = new Map(ctx.baseFour);
  const matchupMap = new Map(ctx.baseMatchup);

  let repeatPartnerPairs = 0;
  let repeatOpponentPairs = 0;
  let mixedViolations = 0;
  let sameMatchupRepeats = 0;
  let maxPartnerCount = 0;
  let maxOpponentCount = 0;
  let totalGap = 0;
  let maxGap = 0;
  let overGapCount = 0;
  let totalMatches = 0;
  let streakOverEvents = 0;
  let consecByeEvents = 0;
  let lockedPairBreaks = 0;
  let cost = 0;
  const isBalancedMode = ctx.mode === GroupMode.BALANCED || (ctx.mode === GroupMode.ROTATION && ctx.rotation === RotationKind.MEXICANO);

  let prevFours = new Set<string>();
  let prevOpps = new Set<number>();
  let prevPartners = new Set<number>();
  if (ctx.prevRoundMatchups.length > 0) {
    for (const pm of ctx.prevRoundMatchups) {
      const [pa, pb] = pm.teams;
      if (ctx.teamSize === 2) {
        prevPartners.add(pairIdx(pa[0], pa[1], N));
        prevPartners.add(pairIdx(pb[0], pb[1], N));
        prevFours.add(fourKeySorted([...pa, ...pb]));
      }
      for (const a of pa) {
        for (const b of pb) {
          prevOpps.add(pairIdx(a, b, N));
        }
      }
    }
  }

  for (const r of rounds) {
    const activeSet = new Set<number>();
    const curFours = new Set<string>();
    const curOpps = new Set<number>();
    const curPartners = new Set<number>();

    for (const m of r.matches) {
      totalMatches++;
      const a = m.teamA;
      const b = m.teamB;
      const all = [...a, ...b];
      for (const p of all) activeSet.add(p);

      // 实力差 + 同场层级跨度
      const gap = matchStrengthGap(ctx, a, b);
      totalGap += gap;
      if (gap > maxGap) maxGap = gap;
      if (ctx.mode === GroupMode.BALANCED && gap > 3.0) overGapCount++;
      const scoreGap = matchScoreGap(ctx, a, b);
      cost += gapPenalty(w, scoreGap, ctx.teamSize === 2 && isBalancedMode);
      if (w.spread > 0 && ctx.teamSize === 2) {
        cost += w.spread * courtSpreadCost(ctx, all);
      }

      // 完全同阵容
      const mk = matchupKey(a, b);
      const prevMc = matchupMap.get(mk) ?? 0;
      if (prevMc >= 1) {
        sameMatchupRepeats++;
        cost += w.matchup * (prevMc + 1);
      }
      matchupMap.set(mk, prevMc + 1);

      // 混双 & 搭档 & 固搭
      if (ctx.teamSize === 2) {
        for (const team of [a, b]) {
          const [p0, p1] = team;
          const pk = pairIdx(p0, p1, N);
          const pc = partnerMap.get(pk) ?? 0;
          if (pc >= 1) {
            repeatPartnerPairs++;
            cost += w.partner * (pc * pc + pc);
          }
          partnerMap.set(pk, pc + 1);
          if (pc + 1 > maxPartnerCount) maxPartnerCount = pc + 1;
          if (prevPartners.has(pk)) cost += w.adjPartner;
          curPartners.add(pk);

          if (ctx.wantMixed && isSameSexViolation(ctx.genders[p0], ctx.genders[p1])) {
            mixedViolations++;
            const v0 = mixViol[p0]++;
            const v1 = mixViol[p1]++;
            cost += w.mixed + w.mixShare * (tri(v0) + tri(v1));
          }
        }

        const fk = fourKeySorted(all);
        const fc = fourMap.get(fk) ?? 0;
        if (fc >= 1) {
          cost += w.four * (fc + 1);
        }
        fourMap.set(fk, fc + 1);
        if (prevFours.has(fk)) cost += w.adjFour;
        curFours.add(fk);
      }

      // 对手计数
      for (const p0 of a) {
        for (const p1 of b) {
          const ok = pairIdx(p0, p1, N);
          const oc = opponentMap.get(ok) ?? 0;
          if (oc >= 1) {
            repeatOpponentPairs++;
            cost += oc >= 3 ? w.opponent * oc * oc * 12 : w.opponent * (oc * oc + oc);
          }
          opponentMap.set(ok, oc + 1);
          if (oc + 1 > maxOpponentCount) maxOpponentCount = oc + 1;
          if (prevOpps.has(ok)) cost += w.adjOpponent;
          curOpps.add(ok);
        }
      }
    }

    // 检查本轮固搭同队约束
    if (ctx.teamSize === 2) {
      for (const m of r.matches) {
        const checkTeam = (team: number[], other: number[]) => {
          for (const p of team) {
            const mate = ctx.partnerLock[p];
            if (mate !== -1 && mate > p && !team.includes(mate) && (other.includes(mate) || activeSet.has(mate))) {
              lockedPairBreaks++;
              cost += LOCKED_PAIR_PENALTY;
            }
          }
        };
        checkTeam(m.teamA, m.teamB);
        checkTeam(m.teamB, m.teamA);
      }
    }

    // 轮空与连打
    const byeSet = new Set(r.byes);
    for (let p = 0; p < N; p++) {
      if (activeSet.has(p)) {
        played[p]++;
        streak[p]++;
        if (streak[p] > maxStreak[p]) maxStreak[p] = streak[p];
        lastBye[p] = 0;
        cost += streakStepCost(w, streak[p], ctx.lbStreak);
        if (streak[p] > ctx.lbStreak + 1) streakOverEvents++;
      } else {
        streak[p] = 0;
        if (byeSet.has(p)) {
          const prevB = byes[p]++;
          cost += w.tally * prevB;
          if (lastBye[p]) {
            consecByeEvents++;
            cost += w.consecBye;
          }
          lastBye[p] = 1;
        }
      }
    }

    prevFours = curFours;
    prevOpps = curOpps;
    prevPartners = curPartners;
  }

  // 本次生成的实际出场区间（非外部历史总和，用于本段调度 metrics 对账）
  const localApps = new Int32Array(N);
  for (const r of rounds) {
    for (const m of r.matches) {
      for (const id of m.teamA) localApps[id]++;
      for (const id of m.teamB) localApps[id]++;
    }
  }
  let appMin = rounds.length > 0 ? Infinity : 0;
  let appMax = 0;
  let maxConsec = 0;
  for (let p = 0; p < N; p++) {
    if (localApps[p] < appMin) appMin = localApps[p];
    if (localApps[p] > appMax) appMax = localApps[p];
    if (maxStreak[p] > maxConsec) maxConsec = maxStreak[p];
  }

  // 混双同性别违例均摊度（方差惩罚）
  let mixViolFairnessPenalty = 0;
  if (ctx.wantMixed) {
    const sumViol = (arr: number[]) => {
      if (arr.length <= 1) return 0;
      let maxV = 0;
      let minV = Infinity;
      for (const v of arr) {
        if (v > maxV) maxV = v;
        if (v < minV) minV = v;
      }
      return Math.max(0, maxV - minV - 1) * 50 + arr.reduce((s, v) => s + v * v, 0);
    };
    const mViols: number[] = [];
    const fViols: number[] = [];
    for (let p = 0; p < N; p++) {
      if (isMale(ctx.genders[p])) mViols.push(mixViol[p]);
      else if (isFemale(ctx.genders[p])) fViols.push(mixViol[p]);
    }
    mixViolFairnessPenalty = sumViol(mViols) + sumViol(fViols);
  }

  // 单打对手去重指标对齐 metrics.maxOpponentCount & partner=0
  const metrics: EngineMetrics = {
    totalMatches,
    rounds: rounds.length,
    appearancesMin: appMin === Infinity ? 0 : appMin,
    appearancesMax: appMax,
    byePerRound: ctx.byeCount,
    repeatPartnerPairs,
    repeatOpponentPairs,
    mixedViolations,
    maxConsecutivePlays: maxConsec,
    sameMatchupRepeats,
    maxPartnerCount: ctx.teamSize === 1 ? 0 : maxPartnerCount,
    maxOpponentCount,
    avgStrengthGap: totalMatches > 0 ? round2(totalGap / totalMatches) : 0,
  };

  return {
    metrics,
    maxGap,
    overGapCount,
    streakOverEvents,
    consecByeEvents,
    lockedPairBreaks,
    mixViolFairnessPenalty,
    unscaledCost: cost,
  };
}

// ============ 多目标择优比较器 ============
function isBetterEval(
  a: EvalResult,
  b: EvalResult,
  qualityOff: ReadonlySet<QualityTerm>,
  N: number,
  R: number,
  activeSlots: number,
  mode: GroupMode,
  teamSize: number,
): boolean {
  // 0. 固搭硬保证
  if (a.lockedPairBreaks !== b.lockedPairBreaks) return a.lockedPairBreaks < b.lockedPairBreaks;

  // 1. 轮空 / 出场公平差
  const appSpreadA = a.metrics.appearancesMax - a.metrics.appearancesMin;
  const appSpreadB = b.metrics.appearancesMax - b.metrics.appearancesMin;
  if (appSpreadA !== appSpreadB) return appSpreadA < appSpreadB;

  // 2. 体力：超下界连打 & 连续轮空
  if (!qualityOff.has('fatigue')) {
    if (a.streakOverEvents !== b.streakOverEvents) return a.streakOverEvents < b.streakOverEvents;
    if (a.consecByeEvents !== b.consecByeEvents) return a.consecByeEvents < b.consecByeEvents;
    if (a.metrics.maxConsecutivePlays !== b.metrics.maxConsecutivePlays) {
      return a.metrics.maxConsecutivePlays < b.metrics.maxConsecutivePlays;
    }
  }

  // 3. 混双总违例 & 同性均摊
  if (a.metrics.mixedViolations !== b.metrics.mixedViolations) {
    return a.metrics.mixedViolations < b.metrics.mixedViolations;
  }
  if (a.mixViolFairnessPenalty !== b.mixViolFairnessPenalty) {
    return a.mixViolFairnessPenalty < b.mixViolFairnessPenalty;
  }

  // 3.5 双打平衡模式实力差超阈值 (> 3.0) 门槛；美式社交拦住极端一边倒 (> 7.4)
  if (!qualityOff.has('gap')) {
    if (mode === GroupMode.BALANCED && teamSize === 2 && a.overGapCount !== b.overGapCount) {
      return a.overGapCount < b.overGapCount;
    }
    const stompA = a.maxGap >= 7.5 ? 1 : 0;
    const stompB = b.maxGap >= 7.5 ? 1 : 0;
    if (stompA !== stompB) return stompA < stompB;
  }

  // 4. 重复约束：整场原样重演 -> 搭档重复 -> 对手重复
  if (!qualityOff.has('repeat')) {
    if (a.metrics.sameMatchupRepeats !== b.metrics.sameMatchupRepeats) {
      return a.metrics.sameMatchupRepeats < b.metrics.sameMatchupRepeats;
    }
    const maxSlots = R * activeSlots;
    if (maxSlots <= 160) {
      if (a.metrics.repeatPartnerPairs !== b.metrics.repeatPartnerPairs) {
        return a.metrics.repeatPartnerPairs < b.metrics.repeatPartnerPairs;
      }
      if (a.metrics.maxPartnerCount !== b.metrics.maxPartnerCount) {
        return a.metrics.maxPartnerCount < b.metrics.maxPartnerCount;
      }
      if (a.metrics.maxOpponentCount !== b.metrics.maxOpponentCount) {
        return a.metrics.maxOpponentCount < b.metrics.maxOpponentCount;
      }
      if (a.metrics.repeatOpponentPairs !== b.metrics.repeatOpponentPairs) {
        return a.metrics.repeatOpponentPairs < b.metrics.repeatOpponentPairs;
      }
    }
  }

  // 5. 实力差
  if (!qualityOff.has('gap') && a.metrics.avgStrengthGap !== b.metrics.avgStrengthGap) {
    if (Math.abs(a.metrics.avgStrengthGap - b.metrics.avgStrengthGap) > 0.25) {
      return a.metrics.avgStrengthGap < b.metrics.avgStrengthGap;
    }
  }

  // 6. 综合代价兜底
  return a.unscaledCost < b.unscaledCost;
}

// ============ 选定每轮轮空集合 ============
interface RunningState {
  played: Int32Array;
  byes: Int32Array;
  streak: Int32Array;
  lastBye: Uint8Array;
  mixViol: Int32Array;
  partner: Map<number, number>;
  opponent: Map<number, number>;
  four: Map<string, number>;
  matchup: Map<string, number>;
  prevPartners: Set<number>;
  prevOpps: Set<number>;
  prevFours: Set<string>;
}

function createInitialState(ctx: Context): RunningState {
  const prevPartners = new Set<number>();
  const prevOpps = new Set<number>();
  const prevFours = new Set<string>();
  for (const pm of ctx.prevRoundMatchups) {
    const [pa, pb] = pm.teams;
    if (ctx.teamSize === 2) {
      prevPartners.add(pairIdx(pa[0], pa[1], ctx.N));
      prevPartners.add(pairIdx(pb[0], pb[1], ctx.N));
      prevFours.add(fourKeySorted([...pa, ...pb]));
    }
    for (const a of pa) for (const b of pb) prevOpps.add(pairIdx(a, b, ctx.N));
  }
  return {
    played: new Int32Array(ctx.basePlayed),
    byes: new Int32Array(ctx.baseByes),
    streak: new Int32Array(ctx.baseStreak),
    lastBye: new Uint8Array(ctx.baseLastBye),
    mixViol: new Int32Array(ctx.baseMixViol),
    partner: new Map(ctx.basePartner),
    opponent: new Map(ctx.baseOpponent),
    four: new Map(ctx.baseFour),
    matchup: new Map(ctx.baseMatchup),
    prevPartners,
    prevOpps,
    prevFours,
  };
}

function chooseRoundByes(
  ctx: Context,
  state: RunningState,
  w: Weights,
  rng: () => number,
): { active: number[]; byes: number[] } {
  const { N, byeCount } = ctx;
  if (byeCount === 0) {
    return { active: Array.from({ length: N }, (_, i) => i), byes: [] };
  }

  // 基础轮空评分（小者优先歇）：
  // 1) 若 prioritizeLate 或有历史，先比较 played 次数（出战多的人优先轮空，迟到出战少的人优先上场）
  // 2) 非 prioritizeLate：常规比已轮空次数 byes[p]（轮空少者先歇，保证累计轮空均匀）
  // 3) 上一轮刚歇过的尽量不再连歇 (+consecBye)
  // 4) 连打高/快到 lbStreak 的优先歇，防止超长连打
  // 5) 墨式：积分越高越尽量晚点歇/仅按公平轮空次数限制
  // 6) 相同分用随机数彻底打散，消除对报名顺序的偏倚 (C12)
  const randJitter = new Float64Array(N);
  for (let i = 0; i < N; i++) randJitter[i] = rng();

  const scoreForRest = (p: number): number => {
    let s = 0;
    if (ctx.prioritizeLate && ctx.hasExternalHistory) {
      // played 越少，越不该歇（分数越高）；played 越多越该歇
      s -= state.played[p] * 10000;
    } else {
      // 已轮空越少越该歇
      s += state.byes[p] * 10000;
    }
    if (state.lastBye[p]) s += 3000;
    if (state.streak[p] >= ctx.lbStreak) s -= 400 + (state.streak[p] - ctx.lbStreak) * 500;
    if (ctx.mode === GroupMode.ROTATION && ctx.rotation === RotationKind.MEXICANO && ctx.hasStandings) {
      // 同轮空次下让积分低者先轮空？注意 PrefixFair/byes 已主导公平，仅作极微 tie-break 避免破坏 C12
      s += ctx.rating[p] * 0.001;
    }
    s += randJitter[p];
    return s;
  };

  // 先按 scoreForRest 升序排，前 byeCount 个为初始候补轮空组
  const candidates = Array.from({ length: N }, (_, i) => i).sort((a, b) => scoreForRest(a) - scoreForRest(b));
  const byeSet = new Set(candidates.slice(0, byeCount));

  // 如果开混双且男女不均等，在同累计轮空档内微调谁轮空，以达到该轮最小违例下界 (C5 / C7)
  if (ctx.wantMixed) {
    let nM = 0;
    let nF = 0;
    let nU = 0;
    for (let p = 0; p < N; p++) {
      if (byeSet.has(p)) continue;
      if (isMale(ctx.genders[p])) nM++;
      else if (isFemale(ctx.genders[p])) nF++;
      else nU++;
    }
    let curViol = minMixedViolationsForCounts(nM, nF, nU);

    if (curViol > 0) {
      let minBye = Infinity;
      for (const b of byeSet) minBye = Math.min(minBye, state.byes[b]);
      // 尝试用相同或不超过 minBye 的上场者与轮空者互换
      let improved = true;
      while (improved && curViol > 0) {
        improved = false;
        let bestSwap: [number, number] | null = null;
        let bestViol = curViol;

        for (const outP of byeSet) {
          for (let inP = 0; inP < N; inP++) {
            if (byeSet.has(inP)) continue;
            if (!ctx.prioritizeLate && state.byes[inP] > state.byes[outP]) continue;
            if (state.lastBye[inP]) continue;

            const dM = (isMale(ctx.genders[outP]) ? 1 : 0) - (isMale(ctx.genders[inP]) ? 1 : 0);
            const dF = (isFemale(ctx.genders[outP]) ? 1 : 0) - (isFemale(ctx.genders[inP]) ? 1 : 0);
            const dU =
              (ctx.genders[outP] === Gender.UNKNOWN ? 1 : 0) -
              (ctx.genders[inP] === Gender.UNKNOWN ? 1 : 0);
            const nextV = minMixedViolationsForCounts(nM + dM, nF + dF, nU + dU);
            if (nextV < bestViol) {
              bestViol = nextV;
              bestSwap = [outP, inP];
            }
          }
        }
        if (bestSwap) {
          const [outP, inP] = bestSwap;
          byeSet.delete(outP);
          byeSet.add(inP);
          nM += (isMale(ctx.genders[outP]) ? 1 : 0) - (isMale(ctx.genders[inP]) ? 1 : 0);
          nF += (isFemale(ctx.genders[outP]) ? 1 : 0) - (isFemale(ctx.genders[inP]) ? 1 : 0);
          nU +=
            (ctx.genders[outP] === Gender.UNKNOWN ? 1 : 0) -
            (ctx.genders[inP] === Gender.UNKNOWN ? 1 : 0);
          curViol = bestViol;
          improved = true;
        }
      }
    }
  }

  // 若有固搭，且其中一人在轮空、另一人在场，尽量在同轮空次数下把固搭凑齐一起打或一起歇
  if (ctx.teamSize === 2) {
    for (let p = 0; p < N; p++) {
      const mate = ctx.partnerLock[p];
      if (mate !== -1 && mate > p && byeSet.has(p) !== byeSet.has(mate)) {
        const resting = byeSet.has(p) ? p : mate;
        const playing = byeSet.has(p) ? mate : p;
        // 寻找另一名未锁定且轮空数相同或相近的替换 resting 休息，让固搭一起上场
        for (let alt = 0; alt < N; alt++) {
          if (byeSet.has(alt) || alt === playing) continue;
          if (ctx.partnerLock[alt] !== -1 && !byeSet.has(ctx.partnerLock[alt])) continue;
          if (!ctx.prioritizeLate && state.byes[alt] > state.byes[resting]) continue;
          byeSet.delete(resting);
          byeSet.add(alt);
          break;
        }
      }
    }
  }

  const active: number[] = [];
  const byes: number[] = [];
  for (let p = 0; p < N; p++) {
    if (byeSet.has(p)) byes.push(p);
    else active.push(p);
  }
  return { active, byes };
}

// ============ 单场最优拆队与场次增量代价 ============
function scoreCourtMatch(
  ctx: Context,
  state: RunningState,
  w: Weights,
  a: number[],
  b: number[],
): number {
  const N = ctx.N;
  const isBalancedMode = ctx.mode === GroupMode.BALANCED || (ctx.mode === GroupMode.ROTATION && ctx.rotation === RotationKind.MEXICANO);
  const gap = matchScoreGap(ctx, a, b);
  let cost = gapPenalty(w, gap, ctx.teamSize === 2 && isBalancedMode);

  if (ctx.teamSize === 1) {
    const p0 = a[0];
    const p1 = b[0];
    const ok = pairIdx(p0, p1, N);
    const oc = state.opponent.get(ok) ?? 0;
    if (oc >= 1) cost += oc >= 3 ? w.opponent * oc * oc * 12 : w.opponent * (oc * oc + oc);
    if (state.prevOpps.has(ok)) cost += w.adjOpponent;
    const mk = matchupKey(a, b);
    const mc = state.matchup.get(mk) ?? 0;
    if (mc >= 1) cost += w.matchup * (mc + 1);
    return cost;
  }

  const all = [a[0], a[1], b[0], b[1]];
  if (w.spread > 0) cost += w.spread * courtSpreadCost(ctx, all);

  const mk = matchupKey(a, b);
  const mc = state.matchup.get(mk) ?? 0;
  if (mc >= 1) cost += w.matchup * (mc + 1);

  const fk = fourKeySorted(all);
  const fc = state.four.get(fk) ?? 0;
  if (fc >= 1) cost += w.four * (fc + 1);
  if (state.prevFours.has(fk)) cost += w.adjFour;

  for (const team of [a, b]) {
    const [p0, p1] = team;
    const pk = pairIdx(p0, p1, N);
    const pc = state.partner.get(pk) ?? 0;
    if (pc >= 1) cost += w.partner * (pc * pc + pc);
    if (state.prevPartners.has(pk)) cost += w.adjPartner;

    if (ctx.wantMixed && isSameSexViolation(ctx.genders[p0], ctx.genders[p1])) {
      const v0 = state.mixViol[p0];
      const v1 = state.mixViol[p1];
      cost += w.mixed + w.mixShare * (tri(v0) + tri(v1));
    }

    if (ctx.partnerLock[p0] !== -1 && ctx.partnerLock[p0] !== p1) {
      cost += LOCKED_PAIR_PENALTY;
    }
    if (ctx.partnerLock[p1] !== -1 && ctx.partnerLock[p1] !== p0) {
      cost += LOCKED_PAIR_PENALTY;
    }
  }

  for (const p0 of a) {
    for (const p1 of b) {
      const ok = pairIdx(p0, p1, N);
      const oc = state.opponent.get(ok) ?? 0;
      if (oc >= 1) cost += oc >= 3 ? w.opponent * oc * oc * 12 : w.opponent * (oc * oc + oc);
      if (state.prevOpps.has(ok)) cost += w.adjOpponent;
    }
  }

  return cost;
}

/** 给定 4 名球员，枚举全部 3 种 2v2 拆队，返回最小代价的对阵 */
function bestDoublesSplit(
  ctx: Context,
  state: RunningState,
  w: Weights,
  four: [number, number, number, number],
  rng: () => number,
): { match: InternalMatch; cost: number } {
  const [p0, p1, p2, p3] = four;
  const splits: [number[], number[]][] = [
    [
      [p0, p1],
      [p2, p3],
    ],
    [
      [p0, p2],
      [p1, p3],
    ],
    [
      [p0, p3],
      [p1, p2],
    ],
  ];
  let bestCost = Infinity;
  let bestSplit = splits[0];
  for (const [ta, tb] of splits) {
    const c = scoreCourtMatch(ctx, state, w, ta, tb) + rng() * 1e-4;
    if (c < bestCost) {
      bestCost = c;
      bestSplit = [ta, tb];
    }
  }
  return {
    match: { teamA: bestSplit[0], teamB: bestSplit[1] },
    cost: bestCost,
  };
}

// ============ 分片成场 & 单轮局部搜索 ============
function initCourtsForRound(
  ctx: Context,
  active: number[],
  state: RunningState,
  w: Weights,
  rng: () => number,
): number[][] {
  const { activeCourts, perCourt } = ctx;
  if (activeCourts === 0) return [];

  let ordered: number[];

  if (ctx.mode === GroupMode.ROTATION && ctx.rotation === RotationKind.MEXICANO && ctx.hasStandings) {
    // 墨式有积分时：严格按 rating (standings) 降序分场；同分仅微扰
    ordered = [...active].sort((a, b) => {
      const diff = ctx.rating[b] - ctx.rating[a];
      if (Math.abs(diff) > 1e-6) return diff;
      return rng() - 0.5;
    });

    // 若开启混双且活跃场地 > 1：每片场地优先从最靠前的候选里凑齐「2 男 2 女（或 UNKNOWN 补齐）」(C6)
    if (ctx.wantMixed && ctx.teamSize === 2 && activeCourts > 1) {
      const remaining = [...ordered];
      const courts: number[][] = [];
      for (let c = 0; c < activeCourts; c++) {
        const picked: number[] = [];
        const pickOne = (pred: (p: number) => boolean): boolean => {
          const idx = remaining.findIndex(pred);
          if (idx < 0) return false;
          picked.push(remaining.splice(idx, 1)[0]);
          return true;
        };
        // 按积分顺序优先凑男女各两人（可用 UNKNOWN 兜底）
        for (let t = 0; t < 2; t++) {
          if (!pickOne((p) => isMale(ctx.genders[p]))) {
            pickOne((p) => ctx.genders[p] === Gender.UNKNOWN);
          }
        }
        for (let t = 0; t < 2; t++) {
          if (!pickOne((p) => isFemale(ctx.genders[p]))) {
            pickOne((p) => ctx.genders[p] === Gender.UNKNOWN);
          }
        }
        while (picked.length < perCourt && remaining.length > 0) {
          picked.push(remaining.shift()!);
        }
        courts.push(picked);
      }
      return courts;
    }
  } else if (ctx.mode === GroupMode.BALANCED && ctx.balanceStyle === 'TIERED' && activeCourts > 1 && state.played[active[0]] === 0) {
    // 平衡 TIERED 首轮按水平权重降序（同权重内随机打散），后续轮次靠 spread + 轮换兼顾同层与不重复
    ordered = [...active].sort((a, b) => {
      const diff = ctx.weights[b] - ctx.weights[a];
      if (Math.abs(diff) > 1e-6) return diff;
      return rng() - 0.5;
    });
    if (ctx.wantMixed && ctx.teamSize === 2) {
      // 混双 TIERED 首轮：每片场地取同分段高水平 2 男 + 2 女（C8）
      const males = ordered.filter((p) => isMale(ctx.genders[p]));
      const females = ordered.filter((p) => isFemale(ctx.genders[p]));
      const others = ordered.filter((p) => ctx.genders[p] === Gender.UNKNOWN);
      const courts: number[][] = [];
      for (let c = 0; c < activeCourts; c++) {
        const chunk: number[] = [];
        for (let k = 0; k < 2; k++) {
          if (males.length > 0) chunk.push(males.shift()!);
          else if (others.length > 0) chunk.push(others.shift()!);
        }
        for (let k = 0; k < 2; k++) {
          if (females.length > 0) chunk.push(females.shift()!);
          else if (others.length > 0) chunk.push(others.shift()!);
        }
        while (chunk.length < perCourt) {
          const rest = males.shift() ?? females.shift() ?? others.shift();
          if (rest == null) break;
          chunk.push(rest);
        }
        courts.push(chunk);
      }
      return courts;
    }
  } else {
    // 美式 / 无积分墨式 / BALANCED 后续轮次与 MIXED_ALL：打散后由跨场局部搜索综合权衡去重、实力差与层级跨度
    ordered = shuffle(active, rng);
    if (ctx.mode === GroupMode.BALANCED && ctx.teamSize === 1 && state.played[active[0]] === 0) {
      ordered.sort((a, b) => ctx.weights[b] - ctx.weights[a] || rng() - 0.5);
    }
  }

  // 把固搭放进同一片场地（仅当不是严格按 standings 锁场的墨式时）
  if (ctx.teamSize === 2 && !(ctx.mode === GroupMode.ROTATION && ctx.rotation === RotationKind.MEXICANO && ctx.hasStandings)) {
    const pos = new Map<number, number>();
    ordered.forEach((p, idx) => pos.set(p, idx));
    for (let i = 0; i < ordered.length; i++) {
      const p = ordered[i];
      const mate = ctx.partnerLock[p];
      if (mate !== -1 && mate > p && pos.has(mate)) {
        const courtStart = Math.floor(i / perCourt) * perCourt;
        const mateIdx = pos.get(mate)!;
        if (Math.floor(mateIdx / perCourt) !== Math.floor(i / perCourt)) {
          const swapTarget = courtStart + ((i % perCourt) === perCourt - 1 ? perCourt - 2 : perCourt - 1);
          if (swapTarget !== i && swapTarget < ordered.length) {
            const displaced = ordered[swapTarget];
            ordered[swapTarget] = mate;
            ordered[mateIdx] = displaced;
            pos.set(mate, swapTarget);
            pos.set(displaced, mateIdx);
          }
        }
      }
    }
  }

  const courts: number[][] = [];
  for (let c = 0; c < activeCourts; c++) {
    courts.push(ordered.slice(c * perCourt, (c + 1) * perCourt));
  }
  // 把美式/混合模式的单人拆分和最优拆队交给局部搜索完成
  void state;
  void w;
  return courts;
}

function buildCourtMatch(
  ctx: Context,
  state: RunningState,
  w: Weights,
  chunk: number[],
  rng: () => number,
): { match: InternalMatch; cost: number } {
  if (ctx.teamSize === 1) {
    const m = { teamA: [chunk[0]], teamB: [chunk[1]] };
    return { match: m, cost: scoreCourtMatch(ctx, state, w, m.teamA, m.teamB) };
  }
  return bestDoublesSplit(ctx, state, w, chunk as [number, number, number, number], rng);
}

function planSingleRound(
  ctx: Context,
  state: RunningState,
  w: Weights,
  rng: () => number,
): InternalRound {
  const { active, byes } = chooseRoundByes(ctx, state, w, rng);
  const { activeCourts, perCourt } = ctx;
  if (activeCourts === 0) {
    return { matches: [], byes };
  }

  const mexicanoLocked = ctx.mode === GroupMode.ROTATION && ctx.rotation === RotationKind.MEXICANO && ctx.hasStandings;
  // 规模大时控制每轮起点数量以保速度（80-100人20场30轮需在百毫秒级完成）
  const starts = activeCourts * perCourt > 32 ? 1 : ctx.mode === GroupMode.ROTATION ? 3 : 2;

  let bestChunks = initCourtsForRound(ctx, active, state, w, rng);
  let bestBuilt = bestChunks.map((ch) => buildCourtMatch(ctx, state, w, ch, rng));
  let bestTotal = bestBuilt.reduce((s, x) => s + x.cost, 0);

  for (let s = 0; s < starts; s++) {
    const chunks = s === 0 ? bestChunks : initCourtsForRound(ctx, active, state, w, rng);
    const built = chunks.map((ch) => buildCourtMatch(ctx, state, w, ch, rng));

    // 多场且非墨式积分锁场时，执行跨场 2-swap 局部搜索（降低混双违例、重复搭档/对手、同4人、实力差、层级跨度）
    if (activeCourts > 1 && !mexicanoLocked) {
      const maxSwaps = Math.min(200, activeCourts * activeCourts * 6);
      let swapIter = 0;
      let improved = true;
      while (improved && swapIter < maxSwaps) {
        improved = false;
        for (let c1 = 0; c1 < activeCourts && swapIter < maxSwaps; c1++) {
          for (let c2 = c1 + 1; c2 < activeCourts && swapIter < maxSwaps; c2++) {
            for (let i = 0; i < perCourt && swapIter < maxSwaps; i++) {
              for (let j = 0; j < perCourt && swapIter < maxSwaps; j++) {
                swapIter++;
                const p1 = chunks[c1][i];
                const p2 = chunks[c2][j];
                const curCost = built[c1].cost + built[c2].cost;

                chunks[c1][i] = p2;
                chunks[c2][j] = p1;
                const nb1 = buildCourtMatch(ctx, state, w, chunks[c1], rng);
                const nb2 = buildCourtMatch(ctx, state, w, chunks[c2], rng);

                if (nb1.cost + nb2.cost + 1e-6 < curCost) {
                  built[c1] = nb1;
                  built[c2] = nb2;
                  improved = true;
                } else {
                  chunks[c1][i] = p1;
                  chunks[c2][j] = p2;
                }
              }
            }
          }
        }
      }
    }

    const total = built.reduce((sum, x) => sum + x.cost, 0);
    if (total + 1e-6 < bestTotal) {
      bestTotal = total;
      bestChunks = chunks;
      bestBuilt = built;
    }
  }

  return {
    matches: bestBuilt.map((b) => b.match),
    byes,
  };
}

function advanceStateWithRound(ctx: Context, state: RunningState, round: InternalRound): void {
  const N = ctx.N;
  const activeSet = new Set<number>();
  const curPartners = new Set<number>();
  const curOpps = new Set<number>();
  const curFours = new Set<string>();

  for (const m of round.matches) {
    const a = m.teamA;
    const b = m.teamB;
    for (const p of a) activeSet.add(p);
    for (const p of b) activeSet.add(p);

    const mk = matchupKey(a, b);
    state.matchup.set(mk, (state.matchup.get(mk) ?? 0) + 1);

    if (ctx.teamSize === 2) {
      for (const team of [a, b]) {
        const pk = pairIdx(team[0], team[1], N);
        state.partner.set(pk, (state.partner.get(pk) ?? 0) + 1);
        curPartners.add(pk);
        if (ctx.wantMixed && isSameSexViolation(ctx.genders[team[0]], ctx.genders[team[1]])) {
          state.mixViol[team[0]]++;
          state.mixViol[team[1]]++;
        }
      }
      const fk = fourKeySorted([...a, ...b]);
      state.four.set(fk, (state.four.get(fk) ?? 0) + 1);
      curFours.add(fk);
    }

    for (const p0 of a) {
      for (const p1 of b) {
        const ok = pairIdx(p0, p1, N);
        state.opponent.set(ok, (state.opponent.get(ok) ?? 0) + 1);
        curOpps.add(ok);
      }
    }
  }

  const byeSet = new Set(round.byes);
  for (let p = 0; p < N; p++) {
    if (activeSet.has(p)) {
      state.played[p]++;
      state.streak[p]++;
      state.lastBye[p] = 0;
    } else {
      state.streak[p] = 0;
      if (byeSet.has(p)) {
        state.byes[p]++;
        state.lastBye[p] = 1;
      }
    }
  }
  state.prevPartners = curPartners;
  state.prevOpps = curOpps;
  state.prevFours = curFours;
}

// ============ 轮空与轮次后优化 ============
/** 利用 PrefixFair 交换轮空轮次，消除连续轮空与超长连打 (C4) */
function optimizeByes(ctx: Context, rounds: InternalRound[]): void {
  const { N, R, byeCount } = ctx;
  if (byeCount === 0 || R <= 1 || ctx.hasExternalHistory || ctx.wantMixed) return;
  if (ctx.mode === GroupMode.ROTATION && ctx.rotation === RotationKind.MEXICANO && ctx.hasStandings) return;

  const isRest = (p: number, r: number) => rounds[r].byes.includes(p);
  const pf = new PrefixFair(N, R, byeCount, isRest);
  const budget = Math.min(400, N * R * 4);
  let steps = 0;

  const isStreakOk = (p: number): number => {
    let cur = 0;
    let pen = 0;
    let prevB = false;
    for (let r = 0; r < R; r++) {
      if (rounds[r].byes.includes(p)) {
        if (prevB) pen += 1000;
        prevB = true;
        cur = 0;
      } else {
        prevB = false;
        cur++;
        if (cur > ctx.lbStreak + 1) pen += 500;
      }
    }
    return pen;
  };

  for (let r1 = 0; r1 < R && steps < budget; r1++) {
    for (let r2 = r1 + 1; r2 < R && steps < budget; r2++) {
      for (let bi = 0; bi < rounds[r1].byes.length && steps < budget; bi++) {
        const p = rounds[r1].byes[bi];
        if (rounds[r2].byes.includes(p)) continue;
        for (let bj = 0; bj < rounds[r2].byes.length && steps < budget; bj++) {
          steps++;
          const q = rounds[r2].byes[bj];
          if (rounds[r1].byes.includes(q)) continue;
          if (!pf.swapOk(p, q, r1, r2)) continue;

          const beforePen = isStreakOk(p) + isStreakOk(q);
          // 试换：r1 中 p 上场 q 歇，r2 中 q 上场 p 歇
          const replacePlayer = (round: InternalRound, outP: number, inP: number) => {
            for (const m of round.matches) {
              for (let k = 0; k < m.teamA.length; k++) if (m.teamA[k] === outP) m.teamA[k] = inP;
              for (let k = 0; k < m.teamB.length; k++) if (m.teamB[k] === outP) m.teamB[k] = inP;
            }
          };
          rounds[r1].byes[bi] = q;
          rounds[r2].byes[bj] = p;
          replacePlayer(rounds[r1], q, p);
          replacePlayer(rounds[r2], p, q);

          const afterPen = isStreakOk(p) + isStreakOk(q);
          if (afterPen < beforePen) {
            pf.applySwap(p, q, r1, r2);
          } else {
            // 回滚
            rounds[r1].byes[bi] = p;
            rounds[r2].byes[bj] = q;
            replacePlayer(rounds[r1], p, q);
            replacePlayer(rounds[r2], q, p);
          }
        }
      }
    }
  }
}

/** 整份赛程轻量退火微调：同轮内对阵换位消除重复/降低实力差 */
function polishSchedule(ctx: Context, rounds: InternalRound[], w: Weights, rng: () => number): void {
  const { R, activeCourts, teamSize } = ctx;
  if (R === 0 || activeCourts === 0) return;
  const maxWork = R * activeCourts * ctx.perCourt;
  if (maxWork > 300) return; // 超大局直接跳过退火，保证秒级以内完成

  let curEval = evaluateRounds(ctx, rounds, w);
  const iters = Math.min(350, R * activeCourts * 36);
  const mexicanoLocked = ctx.mode === GroupMode.ROTATION && ctx.rotation === RotationKind.MEXICANO && ctx.hasStandings;

  for (let step = 0; step < iters; step++) {
    const r = Math.floor(rng() * R);
    const round = rounds[r];
    if (round.matches.length === 0) continue;

    if (teamSize === 2 && (activeCourts === 1 || rng() < 0.55)) {
      // 同场内部改拆队（3 种里换另一种）
      const c = Math.floor(rng() * round.matches.length);
      const m = round.matches[c];
      const origA = [...m.teamA];
      const origB = [...m.teamB];
      const [p0, p1] = origA;
      const [p2, p3] = origB;
      if (rng() < 0.5) {
        m.teamA = [p0, p2];
        m.teamB = [p1, p3];
      } else {
        m.teamA = [p0, p3];
        m.teamB = [p1, p2];
      }
      const nextEval = evaluateRounds(ctx, rounds, w);
      if (nextEval.unscaledCost < curEval.unscaledCost && nextEval.lockedPairBreaks <= curEval.lockedPairBreaks) {
        curEval = nextEval;
      } else {
        m.teamA = origA;
        m.teamB = origB;
      }
    } else if (!mexicanoLocked && round.matches.length > 1) {
      // 同轮跨场互换两人后，对两片双打场地重算最优拆队
      const c1 = Math.floor(rng() * round.matches.length);
      let c2 = Math.floor(rng() * (round.matches.length - 1));
      if (c2 >= c1) c2++;
      const m1 = round.matches[c1];
      const m2 = round.matches[c2];
      const orig1A = [...m1.teamA];
      const orig1B = [...m1.teamB];
      const orig2A = [...m2.teamA];
      const orig2B = [...m2.teamB];

      const side1 = rng() < 0.5 ? m1.teamA : m1.teamB;
      const side2 = rng() < 0.5 ? m2.teamA : m2.teamB;
      const i1 = Math.floor(rng() * side1.length);
      const i2 = Math.floor(rng() * side2.length);
      const tmp = side1[i1];
      side1[i1] = side2[i2];
      side2[i2] = tmp;

      if (teamSize === 2) {
        const four1 = [...m1.teamA, ...m1.teamB];
        const four2 = [...m2.teamA, ...m2.teamB];
        const dummyState = createInitialState(ctx);
        const s1 = bestDoublesSplit(ctx, dummyState, w, four1 as [number, number, number, number], rng).match;
        const s2 = bestDoublesSplit(ctx, dummyState, w, four2 as [number, number, number, number], rng).match;
        m1.teamA = s1.teamA;
        m1.teamB = s1.teamB;
        m2.teamA = s2.teamA;
        m2.teamB = s2.teamB;
      }

      const nextEval = evaluateRounds(ctx, rounds, w);
      if (nextEval.unscaledCost < curEval.unscaledCost && nextEval.lockedPairBreaks <= curEval.lockedPairBreaks) {
        curEval = nextEval;
      } else {
        m1.teamA = orig1A;
        m1.teamB = orig1B;
        m2.teamA = orig2A;
        m2.teamB = orig2B;
      }
    }
  }
}

/** 轮次排序：保持有轮空时连打不恶化（无轮空时减少相邻两轮搭档/对手/同场重合） */
function orderRounds(ctx: Context, rounds: InternalRound[], w: Weights): void {
  const R = rounds.length;
  if (R <= 2 || ctx.byeCount > 0 || (ctx.mode === GroupMode.ROTATION && ctx.rotation === RotationKind.MEXICANO && ctx.hasStandings)) {
    return;
  }
  let curEval = evaluateRounds(ctx, rounds, w);
  let improved = true;
  let guard = 0;
  while (improved && guard < 40) {
    improved = false;
    guard++;
    for (let i = 0; i < R - 1; i++) {
      for (let j = i + 1; j < R; j++) {
        const tmp = rounds[i];
        rounds[i] = rounds[j];
        rounds[j] = tmp;
        const nextEval = evaluateRounds(ctx, rounds, w);
        if (nextEval.unscaledCost + 1e-6 < curEval.unscaledCost) {
          curEval = nextEval;
          improved = true;
        } else {
          rounds[j] = rounds[i];
          rounds[i] = tmp;
        }
      }
    }
  }
}

// ============ 多起点配置文件 ============
interface WeightScale {
  gap?: number;
  spread?: number;
  streak?: number;
}
const RESTART_PROFILES: WeightScale[] = [
  {},
  {},
  { gap: 0.6, spread: 0.4, streak: 0.4 },
  { gap: 1.5, spread: 1.5 },
];

function applyProfile(base: Weights, scale: WeightScale): Weights {
  return {
    ...base,
    gap: base.gap * (scale.gap ?? 1),
    gapQuad: base.gapQuad * (scale.gap ?? 1),
    spread: base.spread * (scale.spread ?? 1),
    streak: base.streak * (scale.streak ?? 1),
  };
}

// ============ 主入口：支持全量与增量接续 ============
export function generateNextRounds(
  inputPlayers: EnginePlayer[],
  inputSettings: EngineSettings,
  history?: ScheduleHistory,
  startRoundIndex = 1,
  tuning?: EngineTuning,
): EngineSchedule {
  const seenIds = new Set<number>();
  for (const p of inputPlayers) {
    if (seenIds.has(p.id)) throw new Error(`duplicate player id: ${p.id}`);
    seenIds.add(p.id);
  }

  const N = inputPlayers.length;
  const teamSize = inputSettings.playType === PlayType.DOUBLES ? 2 : 1;
  const perCourt = teamSize * 2;
  const courtCount = Math.floor(inputSettings.courtCount);
  const R = Math.max(0, Math.floor(inputSettings.rounds));
  const sanitizedSettings: EngineSettings = { ...inputSettings, courtCount, rounds: R };

  if (N < perCourt || courtCount <= 0 || R <= 0) {
    const emptyRounds: EngineRound[] = Array.from({ length: R }, (_, r) => ({
      index: startRoundIndex + r,
      matches: [],
      byes: inputPlayers.map((p) => p.id),
    }));
    return {
      rounds: emptyRounds,
      metrics: {
        totalMatches: 0,
        rounds: R,
        appearancesMin: 0,
        appearancesMax: 0,
        byePerRound: N,
        repeatPartnerPairs: 0,
        repeatOpponentPairs: 0,
        mixedViolations: 0,
        maxConsecutivePlays: 0,
        sameMatchupRepeats: 0,
        maxPartnerCount: 0,
        maxOpponentCount: 0,
        avgStrengthGap: 0,
      },
    };
  }

  const { ctx, baseWeights, qualityOff } = buildContext(inputPlayers, sanitizedSettings, history, tuning);
  const seedBase = sanitizedSettings.seed ?? 1;
  const complexity = ctx.R * ctx.activeCourts * ctx.perCourt;
  const numRestarts = complexity > 240 ? 1 : complexity > 80 ? 2 : RESTART_PROFILES.length;

  let bestRounds: InternalRound[] | null = null;
  let bestEval: EvalResult | null = null;

  for (let p = 0; p < numRestarts; p++) {
    const rng = mulberry32(seedBase * 100003 + p * 7919 + 17);
    const w = applyProfile(baseWeights, RESTART_PROFILES[p]);
    const state = createInitialState(ctx);
    const rounds: InternalRound[] = [];

    for (let r = 0; r < ctx.R; r++) {
      const round = planSingleRound(ctx, state, w, rng);
      rounds.push(round);
      advanceStateWithRound(ctx, state, round);
    }

    optimizeByes(ctx, rounds);
    polishSchedule(ctx, rounds, baseWeights, rng);
    orderRounds(ctx, rounds, baseWeights);

    const evalRes = evaluateRounds(ctx, rounds, baseWeights);
    if (!bestEval || isBetterEval(evalRes, bestEval, qualityOff, ctx.N, ctx.R, ctx.activeSlots, ctx.mode, ctx.teamSize)) {
      bestEval = evalRes;
      bestRounds = rounds;
    }
  }

  const finalRounds: EngineRound[] = (bestRounds ?? []).map((r, rIdx) => ({
    index: startRoundIndex + rIdx,
    matches: r.matches.map((m, cIdx) => {
      const aIds = m.teamA.map((idx) => ctx.extIds[idx]);
      const bIds = m.teamB.map((idx) => ctx.extIds[idx]);
      const sA = effectiveTeamStrength(
        m.teamA.map((idx) => ctx.weights[idx]),
        ctx.teamSize === 1,
      );
      const sB = effectiveTeamStrength(
        m.teamB.map((idx) => ctx.weights[idx]),
        ctx.teamSize === 1,
      );
      return {
        courtNo: cIdx + 1,
        teamA: { ids: aIds, strength: sA },
        teamB: { ids: bIds, strength: sB },
        strengthGap: round1(Math.abs(sA - sB)),
      };
    }),
    byes: r.byes.map((idx) => ctx.extIds[idx]),
  }));

  return {
    rounds: finalRounds,
    metrics: bestEval!.metrics,
  };
}

export function generateSchedule(
  inputPlayers: EnginePlayer[],
  inputSettings: EngineSettings,
  tuning?: EngineTuning,
): EngineSchedule {
  return generateNextRounds(inputPlayers, inputSettings, undefined, 1, tuning);
}
