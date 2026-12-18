import type { PrismaClient } from '@prisma/client';
import {
  ActivityStatus,
  GroupMode,
  MatchStatus,
  PlayType,
  SkillLevel,
  Team,
} from '@badminton/shared';
import { computeAllRatings, type RatingMatchInput } from './engine';

/**
 * 确定性全量重算所有真人的天梯分并写回 User 表。
 * 使用 MySQL 会话级建议锁保证并发记分/改判/取消时严格串行，且先拿锁再建事务快照。
 */
export async function recomputeAllRatings(
  prisma: PrismaClient,
): Promise<{ updatedUsers: number; ratedMatches: number }> {
  return prisma.$transaction(
    async (tx) => {
      const lockRows = await tx.$queryRaw<Array<{ locked: number | bigint | null }>>`
        SELECT GET_LOCK('badminton_ratings', 10) AS locked
      `;
      if (Number(lockRows[0]?.locked ?? 0) !== 1) {
        throw new Error('获取天梯分重算锁超时');
      }

      try {
        const users = await tx.user.findMany({
          select: { id: true, rating: true, ratedGames: true, ratingSeedLevel: true },
        });
        const existingSeedLevels = new Map<number, SkillLevel>();
        for (const u of users) {
          if (u.ratingSeedLevel != null) {
            existingSeedLevels.set(u.id, u.ratingSeedLevel as SkillLevel);
          }
        }

        const rawMatches = await tx.match.findMany({
          where: {
            status: MatchStatus.FINISHED,
            winner: { not: null },
            scoreA: { not: null },
            scoreB: { not: null },
            round: {
              mode: GroupMode.BALANCED,
              activity: { status: { not: ActivityStatus.CANCELLED } },
            },
          },
          select: {
            id: true,
            scoreA: true,
            scoreB: true,
            winner: true,
            status: true,
            finishedAt: true,
            createdAt: true,
            round: {
              select: {
                index: true,
                mode: true,
                playType: true,
                activity: { select: { status: true } },
              },
            },
            players: {
              orderBy: { id: 'asc' },
              select: {
                team: true,
                participant: { select: { userId: true, level: true } },
              },
            },
          },
        });

        const matchInputs: RatingMatchInput[] = rawMatches.map((m) => ({
          id: m.id,
          roundIndex: m.round.index,
          mode: m.round.mode as GroupMode,
          playType: m.round.playType as PlayType,
          status: m.status as MatchStatus,
          activityStatus: m.round.activity.status as ActivityStatus,
          scoreA: m.scoreA,
          scoreB: m.scoreB,
          winner: (m.winner as Team | null) ?? null,
          finishedAt: m.finishedAt,
          createdAt: m.createdAt,
          teamA: m.players
            .filter((p) => p.team === Team.A)
            .map((p) => ({ userId: p.participant.userId, level: p.participant.level as SkillLevel })),
          teamB: m.players
            .filter((p) => p.team === Team.B)
            .map((p) => ({ userId: p.participant.userId, level: p.participant.level as SkillLevel })),
        }));

        const { ratings, ratedMatches } = computeAllRatings(matchInputs, existingSeedLevels);
        let updatedUsers = 0;

        for (const u of users) {
          const next = ratings.get(u.id);
          const nextRating = next?.rating ?? null;
          const nextGames = next?.ratedGames ?? 0;
          const nextSeed = next?.seedLevel ?? null;
          if (
            u.rating !== nextRating ||
            u.ratedGames !== nextGames ||
            (u.ratingSeedLevel as SkillLevel | null) !== nextSeed
          ) {
            await tx.user.update({
              where: { id: u.id },
              data: {
                rating: nextRating,
                ratedGames: nextGames,
                ratingSeedLevel: nextSeed,
              },
            });
            updatedUsers += 1;
          }
        }

        return { updatedUsers, ratedMatches };
      } finally {
        try {
          await tx.$queryRaw`SELECT RELEASE_LOCK('badminton_ratings')`;
        } catch {
          // ignore lock release failure on rolled-back/closed connection
        }
      }
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
}
