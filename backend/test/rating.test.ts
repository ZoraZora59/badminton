import { describe, it, expect } from 'vitest';
import {
  ActivityStatus,
  Gender,
  GroupMode,
  LEVELS,
  MatchStatus,
  PlayType,
  SkillLevel,
  Team,
  displayUserRating,
  ladderEffectiveWeight,
  ladderWeightOffset,
  levelBaseRating,
  levelWeight,
  teamEffectiveRating,
} from '@badminton/shared';
import { computeAllRatings, isRatableMatch, type RatingMatchInput } from '../src/modules/rating/engine';
import { generateSchedule } from '../src/modules/grouping/engine';

function makeMatch(overrides: Partial<RatingMatchInput> = {}): RatingMatchInput {
  return {
    id: 1,
    roundIndex: 1,
    mode: GroupMode.BALANCED,
    playType: PlayType.DOUBLES,
    status: MatchStatus.FINISHED,
    activityStatus: ActivityStatus.ONGOING,
    scoreA: 21,
    scoreB: 15,
    winner: Team.A,
    finishedAt: new Date('2026-09-01T12:00:00Z'),
    createdAt: new Date('2026-09-01T11:00:00Z'),
    teamA: [
      { userId: 1, level: SkillLevel.L3 },
      { userId: 2, level: SkillLevel.L3 },
    ],
    teamB: [
      { userId: 3, level: SkillLevel.L3 },
      { userId: 4, level: SkillLevel.L3 },
    ],
    ...overrides,
  };
}

describe('shared rating — 基准映射与同级约束', () => {
  it('levelBaseRating 严格单调且对未知档位兜底到 DEFAULT_LEVEL(L2)', () => {
    expect(levelBaseRating(SkillLevel.L1)).toBe(900);
    expect(levelBaseRating(SkillLevel.L2)).toBe(1050);
    expect(levelBaseRating(SkillLevel.L3)).toBe(1230);
    expect(levelBaseRating(SkillLevel.L4)).toBe(1470);
    expect(levelBaseRating(SkillLevel.L5)).toBe(1770);
    expect(levelBaseRating(SkillLevel.L6)).toBe(2130);
    expect(levelBaseRating('UNKNOWN' as SkillLevel)).toBe(1050);
  });

  it('displayUserRating 在空值时回落当前级别锚点分，有分时四舍五入展示', () => {
    expect(displayUserRating(SkillLevel.L3, null)).toBe(1230);
    expect(displayUserRating(SkillLevel.L3, undefined)).toBe(1230);
    expect(displayUserRating(SkillLevel.L3, 1284.6)).toBe(1285);
  });

  it('teamEffectiveRating 单打取个人、双打按 0.4*hi + 0.6*lo 计算', () => {
    expect(teamEffectiveRating([])).toBe(0);
    expect(teamEffectiveRating([1300], true)).toBe(1300);
    expect(teamEffectiveRating([1500, 1100], false)).toBe(0.4 * 1500 + 0.6 * 1100);
  });

  it('ladderEffectiveWeight：无对局返回基准权重，任意极端天梯分严格不跨级反转（间隔 >= 0.2）', () => {
    for (const def of LEVELS) {
      expect(ladderWeightOffset(def.level, 1800, 0)).toBe(0);
      expect(ladderWeightOffset(def.level, null, 10)).toBe(0);
      expect(ladderEffectiveWeight(def.level, null, 0)).toBe(levelWeight(def.level));
    }

    for (let i = 0; i < LEVELS.length - 1; i++) {
      const lower = LEVELS[i].level;
      const upper = LEVELS[i + 1].level;
      const maxLower = ladderEffectiveWeight(lower, 10000, 50);
      const minUpper = ladderEffectiveWeight(upper, 0, 50);
      expect(minUpper - maxLower).toBeGreaterThanOrEqual(0.2);
    }
  });

  it('ladderEffectiveWeight：同级内单调递增，置信度前 4 场递增收敛，改 level 沿用同一 rating 平滑重映射', () => {
    const w1 = ladderEffectiveWeight(SkillLevel.L3, 1450, 1);
    const w2 = ladderEffectiveWeight(SkillLevel.L3, 1450, 2);
    const w4 = ladderEffectiveWeight(SkillLevel.L3, 1450, 4);
    const w10 = ladderEffectiveWeight(SkillLevel.L3, 1450, 10);
    expect(w1).toBeGreaterThan(levelWeight(SkillLevel.L3));
    expect(w2).toBeGreaterThan(w1);
    expect(w4).toBeGreaterThan(w2);
    expect(w10).toBe(w4);

    // 同一天梯分 1450：相对 L3(1230) 偏高，相对 L4(1470) 略低，均平滑落在各自档位内
    expect(ladderEffectiveWeight(SkillLevel.L3, 1450, 8)).toBeGreaterThan(levelWeight(SkillLevel.L3));
    expect(ladderEffectiveWeight(SkillLevel.L4, 1450, 8)).toBeLessThan(levelWeight(SkillLevel.L4));
  });
});

describe('rating engine — 全量重放与规则约束', () => {
  it('只统计 BALANCED + FINISHED + 非 CANCELLED + 满编 + 非平局且至少 1 名真人', () => {
    expect(isRatableMatch(makeMatch())).toBe(true);
    expect(isRatableMatch(makeMatch({ mode: GroupMode.ROTATION }))).toBe(false);
    expect(isRatableMatch(makeMatch({ status: MatchStatus.PENDING }))).toBe(false);
    expect(isRatableMatch(makeMatch({ activityStatus: ActivityStatus.CANCELLED }))).toBe(false);
    expect(isRatableMatch(makeMatch({ scoreA: 20, scoreB: 20 }))).toBe(false);
    expect(isRatableMatch(makeMatch({ winner: null }))).toBe(false);
    // 1v2 残局不计入
    expect(
      isRatableMatch(
        makeMatch({
          playType: PlayType.DOUBLES,
          teamA: [{ userId: 1, level: SkillLevel.L3 }],
        }),
      ),
    ).toBe(false);
    // 全 Guest 不计入
    expect(
      isRatableMatch(
        makeMatch({
          playType: PlayType.SINGLES,
          teamA: [{ userId: null, level: SkillLevel.L3 }],
          teamB: [{ userId: null, level: SkillLevel.L3 }],
        }),
      ),
    ).toBe(false);
  });

  it('爆冷胜出涨幅 > 顺风胜出，且大分差涨幅 > 小分差', () => {
    // 顺风赢（L4 赢 L2）
    const fav = computeAllRatings([
      makeMatch({
        id: 1,
        playType: PlayType.SINGLES,
        teamA: [{ userId: 1, level: SkillLevel.L4 }],
        teamB: [{ userId: 2, level: SkillLevel.L2 }],
        scoreA: 21,
        scoreB: 15,
      }),
    ]);
    // 爆冷赢（L2 赢 L4）
    const upset = computeAllRatings([
      makeMatch({
        id: 1,
        playType: PlayType.SINGLES,
        teamA: [{ userId: 1, level: SkillLevel.L2 }],
        teamB: [{ userId: 2, level: SkillLevel.L4 }],
        scoreA: 21,
        scoreB: 15,
      }),
    ]);
    const favGain = fav.ratings.get(1)!.rating - levelBaseRating(SkillLevel.L4);
    const upsetGain = upset.ratings.get(1)!.rating - levelBaseRating(SkillLevel.L2);
    expect(upsetGain).toBeGreaterThan(favGain);

    const smallDiff = computeAllRatings([
      makeMatch({ id: 1, playType: PlayType.SINGLES, teamA: [{ userId: 1, level: SkillLevel.L3 }], teamB: [{ userId: 2, level: SkillLevel.L3 }], scoreA: 21, scoreB: 19 }),
    ]);
    const bigDiff = computeAllRatings([
      makeMatch({ id: 1, playType: PlayType.SINGLES, teamA: [{ userId: 1, level: SkillLevel.L3 }], teamB: [{ userId: 2, level: SkillLevel.L3 }], scoreA: 21, scoreB: 5 }),
    ]);
    expect(bigDiff.ratings.get(1)!.rating).toBeGreaterThan(smallDiff.ratings.get(1)!.rating);
  });

  it('单双打共用、定级期前 10 局 K 更大、含 Guest 局衰减 0.7 且 Guest 不入结果', () => {
    const res1 = computeAllRatings([
      makeMatch({
        id: 1,
        playType: PlayType.SINGLES,
        teamA: [{ userId: 1, level: SkillLevel.L3 }],
        teamB: [{ userId: 2, level: SkillLevel.L3 }],
        scoreA: 21,
        scoreB: 10,
      }),
      makeMatch({
        id: 2,
        playType: PlayType.DOUBLES,
        teamA: [
          { userId: 1, level: SkillLevel.L3 },
          { userId: null, level: SkillLevel.L3 },
        ],
        teamB: [
          { userId: 3, level: SkillLevel.L3 },
          { userId: 4, level: SkillLevel.L3 },
        ],
        scoreA: 21,
        scoreB: 10,
      }),
    ]);
    expect(res1.ratedMatches).toBe(2);
    expect(res1.ratings.get(1)!.ratedGames).toBe(2);

    // 同比分，纯真人 vs 含 Guest
    const allReal = computeAllRatings([
      makeMatch({
        id: 1,
        teamA: [{ userId: 1, level: SkillLevel.L3 }, { userId: 2, level: SkillLevel.L3 }],
        teamB: [{ userId: 3, level: SkillLevel.L3 }, { userId: 4, level: SkillLevel.L3 }],
        scoreA: 21,
        scoreB: 12,
      }),
    ]);
    const withGuest = computeAllRatings([
      makeMatch({
        id: 1,
        teamA: [{ userId: 1, level: SkillLevel.L3 }, { userId: null, level: SkillLevel.L3 }],
        teamB: [{ userId: 3, level: SkillLevel.L3 }, { userId: 4, level: SkillLevel.L3 }],
        scoreA: 21,
        scoreB: 12,
      }),
    ]);
    expect(allReal.ratings.get(1)!.rating).toBeGreaterThan(withGuest.ratings.get(1)!.rating);

    // 前 10 局第 1 场单局涨幅 > 满 10 局后的第 11 场单局涨幅
    const tenMatches = Array.from({ length: 10 }, (_, idx) =>
      makeMatch({
        id: idx + 1,
        roundIndex: idx + 1,
        playType: PlayType.SINGLES,
        teamA: [{ userId: 1, level: SkillLevel.L3 }],
        teamB: [{ userId: 2, level: SkillLevel.L3 }],
        scoreA: 21,
        scoreB: 11,
        finishedAt: new Date(Date.UTC(2026, 8, 1, 10, idx)),
      }),
    );
    const elevenMatches = [
      ...tenMatches,
      makeMatch({
        id: 11,
        roundIndex: 11,
        playType: PlayType.SINGLES,
        teamA: [{ userId: 1, level: SkillLevel.L3 }],
        teamB: [{ userId: 2, level: SkillLevel.L3 }],
        scoreA: 21,
        scoreB: 11,
        finishedAt: new Date(Date.UTC(2026, 8, 1, 10, 10)),
      }),
    ];
    const at0 = levelBaseRating(SkillLevel.L3);
    const after1 = computeAllRatings([tenMatches[0]]);
    const firstGain = after1.ratings.get(1)!.rating - at0;
    const after10 = computeAllRatings(tenMatches);
    const after11 = computeAllRatings(elevenMatches);
    const eleventhGain = after11.ratings.get(1)!.rating - after10.ratings.get(1)!.rating;
    expect(firstGain).toBeGreaterThan(eleventhGain);
  });

  it('确定性排序（与输入数组顺序无关）、保留 seedLevel 防改档洗分、改判/取消重算无漂移', () => {
    const m1 = makeMatch({
      id: 10,
      roundIndex: 1,
      playType: PlayType.SINGLES,
      teamA: [{ userId: 1, level: SkillLevel.L3 }],
      teamB: [{ userId: 2, level: SkillLevel.L3 }],
      scoreA: 21,
      scoreB: 14,
      finishedAt: new Date('2026-09-01T10:00:00Z'),
    });
    const m2 = makeMatch({
      id: 11,
      roundIndex: 2,
      playType: PlayType.SINGLES,
      teamA: [{ userId: 1, level: SkillLevel.L3 }],
      teamB: [{ userId: 3, level: SkillLevel.L3 }],
      scoreA: 15,
      scoreB: 21,
      finishedAt: new Date('2026-09-01T10:20:00Z'),
    });

    const rForward = computeAllRatings([m1, m2]);
    const rReverse = computeAllRatings([m2, m1]);
    expect(rReverse.ratings.get(1)).toEqual(rForward.ratings.get(1));

    // 传入 existingSeedLevels（如用户原先按 L3 起步后来改成了 L4）仍以 L3 seedLevel 为锚重放
    const seeded = computeAllRatings(
      [makeMatch({ id: 20, playType: PlayType.SINGLES, teamA: [{ userId: 1, level: SkillLevel.L4 }], teamB: [{ userId: 2, level: SkillLevel.L4 }] })],
      new Map([[1, SkillLevel.L3]]),
    );
    expect(seeded.ratings.get(1)!.seedLevel).toBe(SkillLevel.L3);

    // 改判翻转胜负再翻回，与初始状态一致；取消唯一对局则从 ratings 中消失
    const rejudged = computeAllRatings([makeMatch({ ...m1, scoreA: 14, scoreB: 21, winner: Team.B })]);
    expect(rejudged.ratings.get(1)!.rating).toBeLessThan(levelBaseRating(SkillLevel.L3));
    const cancelled = computeAllRatings([makeMatch({ ...m1, activityStatus: ActivityStatus.CANCELLED })]);
    expect(cancelled.ratedMatches).toBe(0);
    expect(cancelled.ratings.size).toBe(0);
  });
});

describe('rating + grouping engine — 同级内干预智能平衡分组', () => {
  it('同为 L3 的 4 人局（2 高分 + 2 低分）自动配成强弱互补两队', () => {
    const players = [
      { id: 1, weight: ladderEffectiveWeight(SkillLevel.L3, 1480, 8), gender: Gender.UNKNOWN },
      { id: 2, weight: ladderEffectiveWeight(SkillLevel.L3, 1470, 8), gender: Gender.UNKNOWN },
      { id: 3, weight: ladderEffectiveWeight(SkillLevel.L3, 1020, 8), gender: Gender.UNKNOWN },
      { id: 4, weight: ladderEffectiveWeight(SkillLevel.L3, 1010, 8), gender: Gender.UNKNOWN },
    ];
    const schedule = generateSchedule(players, {
      playType: PlayType.DOUBLES,
      mode: GroupMode.BALANCED,
      courtCount: 1,
      rounds: 1,
      seed: 1,
    });
    const m = schedule.rounds[0].matches[0];
    const highCountA = m.teamA.ids.filter((id) => id === 1 || id === 2).length;
    const highCountB = m.teamB.ids.filter((id) => id === 1 || id === 2).length;
    expect(highCountA).toBe(1);
    expect(highCountB).toBe(1);
  });

  it('同为 L3 的 8 人 TIERED 双场局：高分组与低分组自然分场；极端高分 L2 不挤进 L3 高分组', () => {
    const highIds = new Set([1, 2, 3, 4]);
    const players8 = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({
      id,
      weight: ladderEffectiveWeight(SkillLevel.L3, highIds.has(id) ? 1480 : 1000, 10),
      gender: Gender.UNKNOWN,
    }));
    const s8 = generateSchedule(players8, {
      playType: PlayType.DOUBLES,
      mode: GroupMode.BALANCED,
      balanceStyle: 'TIERED',
      courtCount: 2,
      rounds: 1,
      seed: 1,
    });
    const court1Ids = [...s8.rounds[0].matches[0].teamA.ids, ...s8.rounds[0].matches[0].teamB.ids].sort((a, b) => a - b);
    expect(court1Ids).toEqual([1, 2, 3, 4]);

    // 1 名 L3(1480)、3 名 L3(1000)、4 名 L2(2000 极端虚高) -> TIERED 第 1 场仍全是 4 名 L3
    const mixedTierPlayers = [
      { id: 1, weight: ladderEffectiveWeight(SkillLevel.L3, 1480, 10), gender: Gender.UNKNOWN },
      { id: 2, weight: ladderEffectiveWeight(SkillLevel.L3, 1000, 10), gender: Gender.UNKNOWN },
      { id: 3, weight: ladderEffectiveWeight(SkillLevel.L3, 1000, 10), gender: Gender.UNKNOWN },
      { id: 4, weight: ladderEffectiveWeight(SkillLevel.L3, 1000, 10), gender: Gender.UNKNOWN },
      { id: 5, weight: ladderEffectiveWeight(SkillLevel.L2, 2000, 20), gender: Gender.UNKNOWN },
      { id: 6, weight: ladderEffectiveWeight(SkillLevel.L2, 2000, 20), gender: Gender.UNKNOWN },
      { id: 7, weight: ladderEffectiveWeight(SkillLevel.L2, 2000, 20), gender: Gender.UNKNOWN },
      { id: 8, weight: ladderEffectiveWeight(SkillLevel.L2, 2000, 20), gender: Gender.UNKNOWN },
    ];
    const sMixed = generateSchedule(mixedTierPlayers, {
      playType: PlayType.DOUBLES,
      mode: GroupMode.BALANCED,
      balanceStyle: 'TIERED',
      courtCount: 2,
      rounds: 1,
      seed: 1,
    });
    const topCourt = [...sMixed.rounds[0].matches[0].teamA.ids, ...sMixed.rounds[0].matches[0].teamB.ids].sort((a, b) => a - b);
    expect(topCourt).toEqual([1, 2, 3, 4]);
  });
});
