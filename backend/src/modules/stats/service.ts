import type { PrismaClient } from '@prisma/client';
import type { PartnerSummaryVM, RecentMatchVM, UserStatsVM } from '@badminton/shared';
import { ActivityStatus, Team } from '@badminton/shared';
import { Errors } from '../../lib/errors';
import { toUserVM } from '../users/mapper';

export interface PartnerAgg {
  games: number;
  wins: number;
}

export interface StatMatchInput {
  team: string;
  participantId: number;
  match: {
    id: number;
    scoreA: number | null;
    scoreB: number | null;
    winner: string | null;
    finishedAt?: Date | null;
    createdAt: Date;
    players: Array<{
      participantId: number;
      team: string;
      participant: {
        displayName: string;
        userId: number | null;
      };
    }>;
  };
}

export function aggregateUserMatches(mps: StatMatchInput[], myPartIds: Set<number>) {
  let wins = 0;
  let losses = 0;
  let points = 0;
  const partnerAgg = new Map<number, PartnerAgg>();
  const trendPairs: Array<{ at: number; id: number; pts: number }> = [];
  const matchRows: Array<{ at: number; id: number; row: RecentMatchVM }> = [];

  for (const mp of mps) {
    const match = mp.match;
    const myTeam = mp.team as Team;
    const scoreFor = (myTeam === Team.A ? match.scoreA : match.scoreB) ?? 0;
    const scoreAgainst = (myTeam === Team.A ? match.scoreB : match.scoreA) ?? 0;
    const iWon = match.winner === myTeam;
    if (iWon) wins += 1;
    else losses += 1;
    points += scoreFor;

    const finished = match.finishedAt ?? match.createdAt;
    const ts = finished.getTime();
    trendPairs.push({ at: ts, id: match.id, pts: scoreFor });

    const partners: string[] = [];
    const opponents: string[] = [];
    for (const p of match.players) {
      if (myPartIds.has(p.participantId)) continue;
      if (p.team === myTeam) partners.push(p.participant.displayName);
      else opponents.push(p.participant.displayName);

      // 仅统计同队真人搭档；Guest（无 userId）与对手都不进跨局搭档聚合
      const otherUserId = p.participant.userId;
      if (otherUserId == null || p.team !== myTeam) continue;
      const a = partnerAgg.get(otherUserId) ?? { games: 0, wins: 0 };
      a.games += 1;
      if (iWon) a.wins += 1;
      partnerAgg.set(otherUserId, a);
    }

    matchRows.push({
      at: ts,
      id: match.id,
      row: {
        matchId: match.id,
        playedAt: finished.toISOString(),
        result: iWon ? 'WIN' : 'LOSS',
        scoreFor,
        scoreAgainst,
        partners,
        opponents,
      },
    });
  }

  const totalGames = wins + losses;
  const winRate = totalGames ? Math.round((wins / totalGames) * 100) / 100 : 0;
  const bestPartnerId = pickTop(partnerAgg);
  const nemesisId = pickWorstPartner(partnerAgg, bestPartnerId);
  const trend = trendPairs
    .sort((a, b) => a.at - b.at || a.id - b.id)
    .slice(-7)
    .map((t) => t.pts);
  const recentMatches = matchRows
    .sort((a, b) => b.at - a.at || b.id - a.id)
    .slice(0, 10)
    .map((m) => m.row);

  return {
    totalGames,
    wins,
    losses,
    winRate,
    points,
    partnerAgg,
    bestPartnerId,
    nemesisId,
    trend,
    recentMatches,
  };
}

/**
 * 跨局个人战绩（按 User / openid 聚合）。
 * 排除已取消活动，优先使用真实完赛时间 finishedAt。
 */
export async function getUserStats(prisma: PrismaClient, userId: number): Promise<UserStatsVM> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw Errors.notFound('用户不存在');

  const myParts = await prisma.participant.findMany({ where: { userId }, select: { id: true } });
  const myPartIds = new Set(myParts.map((p) => p.id));

  const empty: UserStatsVM = {
    user: toUserVM(user),
    totalGames: 0,
    wins: 0,
    losses: 0,
    winRate: 0,
    points: 0,
    bestPartner: null,
    nemesis: null,
    trend: [],
    recentMatches: [],
  };
  if (myPartIds.size === 0) return empty;

  const mps = await prisma.matchPlayer.findMany({
    where: {
      participantId: { in: [...myPartIds] },
      match: {
        status: 'FINISHED',
        winner: { not: null },
        round: { activity: { status: { not: ActivityStatus.CANCELLED } } },
      },
    },
    include: {
      match: { include: { players: { include: { participant: true } } } },
    },
  });

  const aggRes = aggregateUserMatches(mps, myPartIds);
  const refUserIds = [aggRes.bestPartnerId, aggRes.nemesisId].filter((x): x is number => x != null);
  const refUsers = refUserIds.length ? await prisma.user.findMany({ where: { id: { in: refUserIds } } }) : [];
  const refMap = new Map(refUsers.map((u) => [u.id, u]));

  const toPartner = (pid: number | null): PartnerSummaryVM | null => {
    if (pid == null) return null;
    const u = refMap.get(pid);
    const stat = aggRes.partnerAgg.get(pid);
    if (!u || !stat) return null;
    return {
      userId: pid,
      displayName: u.nickname,
      avatarUrl: u.avatarUrl || null,
      games: stat.games,
      wins: stat.wins,
      losses: stat.games - stat.wins,
    };
  };

  return {
    user: toUserVM(user),
    totalGames: aggRes.totalGames,
    wins: aggRes.wins,
    losses: aggRes.losses,
    winRate: aggRes.winRate,
    points: aggRes.points,
    bestPartner: toPartner(aggRes.bestPartnerId),
    nemesis: toPartner(aggRes.nemesisId),
    trend: aggRes.trend,
    recentMatches: aggRes.recentMatches,
  };
}

/** 最佳搭档：至少共同赢 1 场（wins >= 1），按 wins 优先、其次 games */
export function pickTop(agg: Map<number, PartnerAgg>): number | null {
  let bestId: number | null = null;
  let best: PartnerAgg | null = null;
  for (const [id, a] of agg) {
    if (a.wins < 1) continue;
    if (!best || a.wins > best.wins || (a.wins === best.wins && a.games > best.games)) {
      best = a;
      bestId = id;
    }
  }
  return bestId;
}

/**
 * 难兄难弟：至少共同输 1 场（losses >= 1），且在循环内跳过 excludeId（最佳搭档）避免错失次多输球搭档
 */
export function pickWorstPartner(agg: Map<number, PartnerAgg>, excludeId: number | null): number | null {
  let worstId: number | null = null;
  let worstLosses = 0;
  let worstGames = 0;
  for (const [id, a] of agg) {
    if (excludeId != null && id === excludeId) continue;
    const losses = a.games - a.wins;
    if (losses < 1) continue;
    if (losses > worstLosses || (losses === worstLosses && a.games > worstGames)) {
      worstLosses = losses;
      worstGames = a.games;
      worstId = id;
    }
  }
  return worstId;
}
