import { describe, it, expect } from 'vitest';
import { cleanRemark, GroupMode, hasRedline } from '@badminton/shared';
import { rankSummaryRows } from '../src/modules/matches/service';
import { aggregateUserMatches, pickTop, pickWorstPartner, type PartnerAgg } from '../src/modules/stats/service';

describe('#10 今日榜口径与竞赛并列名次 (rankSummaryRows)', () => {
  it('轮转模式：少打 1 轮全胜 (4胜 avg 21) 排在打满全输 (5负 avg 19, 总分95) 之前', () => {
    const rank = rankSummaryRows(GroupMode.ROTATION, [
      { participantId: 1, userId: 1, displayName: '打满全输', avatarUrl: null, points: 95, wins: 0, losses: 5, pointDiff: -10 },
      { participantId: 2, userId: 2, displayName: '轮空全胜', avatarUrl: null, points: 84, wins: 4, losses: 0, pointDiff: 44 },
    ]);
    expect(rank.map((r) => r.displayName)).toEqual(['轮空全胜', '打满全输']);
    expect(rank[0].rank).toBe(1);
    expect(rank[0].avgPoints).toBe(21);
    expect(rank[0].avgPointDiff).toBe(11);
    expect(rank[1].rank).toBe(2);
    expect(rank[1].avgPoints).toBe(19);
  });

  it('竞赛并列名次（1, 1, 3）：全部排序键相同并列，下一位顺延到 3', () => {
    const rank = rankSummaryRows(GroupMode.BALANCED, [
      { participantId: 10, userId: 10, displayName: '甲', avatarUrl: null, points: 42, wins: 2, losses: 0, pointDiff: 12 },
      { participantId: 11, userId: 11, displayName: '乙', avatarUrl: null, points: 42, wins: 2, losses: 0, pointDiff: 12 },
      { participantId: 12, userId: 12, displayName: '丙', avatarUrl: null, points: 35, wins: 1, losses: 1, pointDiff: -2 },
    ]);
    expect(rank.map((r) => r.rank)).toEqual([1, 1, 3]);
  });
});

describe('#10 搭档聚合边界 (pickTop / pickWorstPartner / finishedAt)', () => {
  it('最佳搭档要求至少 1 胜；难兄难弟要求至少 1 负且在循环内跳过最佳搭档', () => {
    const agg = new Map<number, PartnerAgg>([
      [1, { games: 5, wins: 3 }], // 3 胜 2 负 -> 最佳搭档
      [2, { games: 2, wins: 0 }], // 0 胜 2 负 -> 难兄难弟（若循环外排除会因 1 的 2 负平局退化为 null）
      [3, { games: 3, wins: 3 }], // 0 负 -> 不应被标为难兄难弟
    ]);
    const best = pickTop(agg);
    expect(best).toBe(1);
    expect(pickWorstPartner(agg, best)).toBe(2);

    const zeroWin = new Map<number, PartnerAgg>([[9, { games: 2, wins: 0 }]]);
    expect(pickTop(zeroWin)).toBeNull();
    expect(pickWorstPartner(zeroWin, null)).toBe(9);

    const zeroLoss = new Map<number, PartnerAgg>([[8, { games: 4, wins: 4 }]]);
    expect(pickTop(zeroLoss)).toBe(8);
    expect(pickWorstPartner(zeroLoss, 8)).toBeNull();
  });

  it('aggregateUserMatches 使用 finishedAt ?? createdAt 并以 match.id 作稳定 tie-break', () => {
    const t0 = new Date('2026-06-27T10:00:00.000Z');
    const tLater = new Date('2026-06-27T12:00:00.000Z');
    const res = aggregateUserMatches(
      [
        {
          team: 'A',
          participantId: 1,
          match: {
            id: 2,
            scoreA: 21,
            scoreB: 15,
            winner: 'A',
            finishedAt: tLater,
            createdAt: t0,
            players: [
              { participantId: 1, team: 'A', participant: { displayName: '我', userId: 100 } },
              { participantId: 2, team: 'B', participant: { displayName: '对手', userId: 101 } },
            ],
          },
        },
        {
          team: 'A',
          participantId: 1,
          match: {
            id: 1,
            scoreA: 18,
            scoreB: 21,
            winner: 'B',
            finishedAt: t0,
            createdAt: t0,
            players: [
              { participantId: 1, team: 'A', participant: { displayName: '我', userId: 100 } },
              { participantId: 2, team: 'B', participant: { displayName: '对手', userId: 101 } },
            ],
          },
        },
      ],
      new Set([1]),
    );
    expect(res.trend).toEqual([18, 21]);
    expect(res.recentMatches.map((m) => m.matchId)).toEqual([2, 1]);
    expect(res.recentMatches[0].playedAt).toBe(tLater.toISOString());
  });
});

describe('#10 共享红线词表与 AA 边界', () => {
  it('命中支付/结算/价格/收款/¥，不误伤 Aaron 或 SaaS', () => {
    expect(hasRedline('现场支付')).toBe(true);
    expect(hasRedline('¥35')).toBe(true);
    expect(cleanRemark('自带球拍，结算另议，欢迎 Aaron')).toBe('自带球拍，欢迎 Aaron。');
    expect(cleanRemark('SaaS 球友群AA制')).toBe('');
    expect(hasRedline('Aaron 一起打球')).toBe(false);
    expect(hasRedline('SaaS 服务群')).toBe(false);
  });
});
