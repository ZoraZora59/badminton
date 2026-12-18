import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  BalanceStyle,
  BoardVM,
  GroupingPreviewReq,
  GroupingScheduleVM,
  GroupingSettings,
  NextRoundReq,
  ParticipantVM,
  ReplanGroupingReq,
} from '@badminton/shared';
import {
  ActivityStatus,
  Gender,
  GroupMode,
  MatchStatus,
  PlayType,
  RotationKind,
  SkillLevel,
  Team,
  ladderEffectiveWeight,
  playerEffectiveWeight,
} from '@badminton/shared';
import { Errors } from '../../lib/errors';
import { toParticipantVM } from '../checkin/mapper';
import { getBoard } from '../matches/service';
import {
  buildHistoryFromRounds,
  generateNextRounds,
  generateSchedule,
  type EnginePlayer,
  type EngineRound,
} from './engine';
import { engineToScheduleVM } from './mapper';

function perCourtOf(playType: PlayType) {
  return playType === PlayType.DOUBLES ? 4 : 2;
}

function toEnginePlayers(
  parts: Array<{
    id: number;
    level: string;
    gender: string;
    isGuest: boolean;
    user?: { rating: number | null; ratedGames: number } | null;
  }>,
  useLadder = false,
): EnginePlayer[] {
  return parts.map((p) => ({
    id: p.id,
    weight: useLadder
      ? ladderEffectiveWeight(
          p.level as SkillLevel,
          p.isGuest ? null : (p.user?.rating ?? null),
          p.isGuest ? 0 : (p.user?.ratedGames ?? 0),
        )
      : playerEffectiveWeight(p.level as SkillLevel, 0),
    gender: p.gender as Gender,
  }));
}

function buildLiveStandings(
  rounds: Array<{
    matches: Array<{
      status: string;
      scoreA: number | null;
      scoreB: number | null;
      players: Array<{ participantId: number; team: string }>;
    }>;
  }>,
): Record<number, number> | undefined {
  const standings: Record<number, number> = {};
  let hasAny = false;
  for (const r of rounds) {
    for (const m of r.matches) {
      if (m.status !== MatchStatus.FINISHED || m.scoreA == null || m.scoreB == null) continue;
      hasAny = true;
      for (const mp of m.players) {
        const pts = mp.team === Team.A ? m.scoreA : m.scoreB;
        standings[mp.participantId] = (standings[mp.participantId] ?? 0) + pts;
      }
    }
  }
  return hasAny ? standings : undefined;
}

async function persistScheduleRounds(
  tx: Prisma.TransactionClient,
  activityId: number,
  rounds: Array<{
    index: number;
    byeParticipantIds: number[];
    matches: Array<{
      courtNo: number;
      teamA: { participants: Array<{ id: number }> };
      teamB: { participants: Array<{ id: number }> };
    }>;
  }>,
  settings: { mode: GroupMode; playType: PlayType; rotation?: RotationKind },
) {
  for (const r of rounds) {
    const round = await tx.round.create({
      data: {
        activityId,
        index: r.index,
        mode: settings.mode,
        playType: settings.playType,
        rotation: settings.rotation ?? null,
        byeJson: r.byeParticipantIds,
      },
    });
    for (const m of r.matches) {
      const match = await tx.match.create({ data: { roundId: round.id, courtNo: m.courtNo } });
      const players = [
        ...m.teamA.participants.map((p) => ({ matchId: match.id, participantId: p.id, team: Team.A })),
        ...m.teamB.participants.map((p) => ({ matchId: match.id, participantId: p.id, team: Team.B })),
      ];
      await tx.matchPlayer.createMany({ data: players });
    }
  }
}

/** 生成对阵草稿（不落库） */
export async function previewGrouping(
  prisma: PrismaClient,
  activityId: number,
  hostId: number,
  req: GroupingPreviewReq,
): Promise<GroupingScheduleVM> {
  const activity = await prisma.activity.findUnique({ where: { id: activityId } });
  if (!activity) throw Errors.notFound('活动不存在');
  if (activity.hostId !== hostId) throw Errors.forbidden('仅局长可操作');

  const uniqueIds = [...new Set(req.participantIds)];
  const parts = await prisma.participant.findMany({
    where: { id: { in: uniqueIds }, activityId },
    include: { user: true },
  });
  if (parts.length !== uniqueIds.length) throw Errors.badRequest('参赛者列表含非法 id');
  const perCourt = perCourtOf(req.playType);
  if (parts.length < perCourt) throw Errors.badRequest(`参赛者不足，至少需要 ${perCourt} 人`);
  if (req.mode === GroupMode.ROTATION && !req.rotation) throw Errors.badRequest('轮转模式需指定 americano/mexicano');

  const useLadder = req.mode === GroupMode.BALANCED && req.useLadder !== false;
  const players = toEnginePlayers(parts, useLadder);
  const balanceStyle: BalanceStyle = req.balanceStyle ?? 'TIERED';

  const schedule = generateSchedule(players, {
    playType: req.playType,
    mode: req.mode,
    rotation: req.rotation,
    courtCount: req.courtCount,
    rounds: req.rounds,
    mixedDoubles: req.mixedDoubles,
    balanceStyle,
    lockedPairs: req.lockedPairs,
    prioritizeLate: req.prioritizeLate,
    seed: req.seed,
  });

  const pmap = new Map<number, ParticipantVM>(parts.map((p) => [p.id, toParticipantVM(p)]));
  const settings: GroupingSettings = {
    playType: req.playType,
    mode: req.mode,
    rotation: req.rotation,
    courtCount: req.courtCount,
    rounds: req.rounds,
    mixedDoubles: req.mixedDoubles,
    balanceStyle,
    lockedPairs: req.lockedPairs,
    prioritizeLate: req.prioritizeLate,
    useLadder,
    seed: req.seed,
  };
  return engineToScheduleVM(schedule, settings, pmap);
}

/**
 * 确认开打：落库 Round/Match/MatchPlayer，活动转 ONGOING。
 * 重新确认默认覆盖旧赛程；但已经记了分的场次不能被覆盖。
 */
export async function confirmGrouping(
  prisma: PrismaClient,
  activityId: number,
  hostId: number,
  schedule: GroupingScheduleVM,
): Promise<BoardVM> {
  const activity = await prisma.activity.findUnique({ where: { id: activityId } });
  if (!activity) throw Errors.notFound('活动不存在');
  if (activity.hostId !== hostId) throw Errors.forbidden('仅局长可确认分组');
  if (activity.status === ActivityStatus.CANCELLED || activity.status === ActivityStatus.FINISHED) {
    throw Errors.conflict('活动已结束或已取消，无法确认分组');
  }

  const pidSet = new Set<number>();
  for (const r of schedule.rounds) {
    for (const id of r.byeParticipantIds) pidSet.add(id);
    for (const m of r.matches) {
      for (const p of m.teamA.participants) pidSet.add(p.id);
      for (const p of m.teamB.participants) pidSet.add(p.id);
    }
  }
  const allPids = [...pidSet];

  await prisma.$transaction(async (tx) => {
    if (allPids.length > 0) {
      const validCount = await tx.participant.count({
        where: { activityId, id: { in: allPids } },
      });
      if (validCount !== allPids.length) {
        throw Errors.badRequest('赛程包含不属于本活动的参赛者');
      }
    }
    const scoredCount = await tx.match.count({
      where: { round: { activityId }, status: MatchStatus.FINISHED },
    });
    if (scoredCount > 0) {
      throw Errors.conflict(
        `本场已经记了 ${scoredCount} 局比分，重新分组会把这些成绩清空。想调整阵容或重排未打轮次，请在看板上操作。`,
      );
    }
    await tx.round.deleteMany({ where: { activityId } });
    await persistScheduleRounds(tx, activityId, schedule.rounds, schedule.settings);
    await tx.activity.update({ where: { id: activityId }, data: { status: ActivityStatus.ONGOING } });
  });

  return getBoard(prisma, activityId);
}

function dbRoundsToEngineRounds(
  rounds: Array<{
    index: number;
    byeJson: unknown;
    matches: Array<{
      courtNo: number;
      players: Array<{ participantId: number; team: string }>;
    }>;
  }>,
): EngineRound[] {
  return rounds.map((r) => ({
    index: r.index,
    byes: Array.isArray(r.byeJson) ? (r.byeJson as number[]) : [],
    matches: r.matches.map((m) => {
      const a = m.players.filter((p) => p.team === Team.A).map((p) => p.participantId);
      const b = m.players.filter((p) => p.team === Team.B).map((p) => p.participantId);
      return {
        courtNo: m.courtNo,
        teamA: { ids: a, strength: 0 },
        teamB: { ids: b, strength: 0 },
        strengthGap: 0,
      };
    }),
  }));
}

/**
 * 重排后续未打轮次：保留已开打/已完成轮次，带上全部历史重新安排剩余 PENDING 轮次
 */
export async function replanRemainingRounds(
  prisma: PrismaClient,
  activityId: number,
  hostId: number,
  req: ReplanGroupingReq,
): Promise<BoardVM> {
  const activity = await prisma.activity.findUnique({ where: { id: activityId } });
  if (!activity) throw Errors.notFound('活动不存在');
  if (activity.hostId !== hostId) throw Errors.forbidden('仅局长可操作');
  if (activity.status !== ActivityStatus.ONGOING && activity.status !== ActivityStatus.SIGNUP) {
    throw Errors.badRequest('活动已结束或取消，无法重排');
  }

  const allRounds = await prisma.round.findMany({
    where: { activityId },
    include: { matches: { include: { players: true }, orderBy: { courtNo: 'asc' } } },
    orderBy: { index: 'asc' },
  });
  if (allRounds.length === 0) throw Errors.badRequest('尚未生成分组');

  const lastLockedIdx = allRounds.reduce((acc, r) => {
    const hasStarted = r.matches.some((m) => m.status !== MatchStatus.PENDING);
    return hasStarted ? Math.max(acc, r.index) : acc;
  }, 0);

  const lockedRounds = allRounds.filter((r) => r.index <= lastLockedIdx);
  const pendingRounds = allRounds.filter((r) => r.index > lastLockedIdx);
  if (pendingRounds.length === 0) {
    throw Errors.badRequest('所有轮次都已开打或结束，如需继续请使用「再加一轮」');
  }

  const uniqueIds = [...new Set(req.participantIds)];
  const allParts = await prisma.participant.findMany({ where: { activityId }, include: { user: true } });
  const partMap = new Map(allParts.map((p) => [p.id, p]));
  const activeParts = uniqueIds.map((id) => partMap.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  if (activeParts.length !== uniqueIds.length) throw Errors.badRequest('参赛者列表含非法 id');

  const refRound = pendingRounds[0];
  const playType = refRound.playType as PlayType;
  const mode = refRound.mode as GroupMode;
  const rotation = (refRound.rotation as RotationKind | null) ?? undefined;
  const perCourt = perCourtOf(playType);
  if (activeParts.length < perCourt) throw Errors.badRequest(`参赛者不足，至少需要 ${perCourt} 人`);

  const useLadder = mode === GroupMode.BALANCED && req.useLadder !== false;
  const activePlayers = toEnginePlayers(activeParts, useLadder);
  const allHistoryPlayers = toEnginePlayers(allParts, useLadder);
  const history = buildHistoryFromRounds(allHistoryPlayers, dbRoundsToEngineRounds(lockedRounds));
  const standings =
    mode === GroupMode.ROTATION && rotation === RotationKind.MEXICANO ? buildLiveStandings(lockedRounds) : undefined;

  const settings: GroupingSettings = {
    playType,
    mode,
    rotation,
    courtCount: activity.courtCount,
    rounds: pendingRounds.length,
    mixedDoubles: activity.mixedDoubles,
    balanceStyle: req.balanceStyle ?? 'TIERED',
    lockedPairs: req.lockedPairs,
    prioritizeLate: req.prioritizeLate ?? true,
    useLadder,
    seed: req.seed ?? Date.now() % 100000,
  };

  const nextSchedule = generateNextRounds(
    activePlayers,
    { ...settings, standings },
    history,
    lastLockedIdx + 1,
  );
  const pmap = new Map<number, ParticipantVM>(activeParts.map((p) => [p.id, toParticipantVM(p)]));
  const vm = engineToScheduleVM(nextSchedule, settings, pmap);
  const pendingIds = pendingRounds.map((r) => r.id);

  await prisma.$transaction(async (tx) => {
    const raced = await tx.match.count({
      where: { roundId: { in: pendingIds }, status: { not: MatchStatus.PENDING } },
    });
    if (raced > 0) {
      throw Errors.conflict('后续轮次刚刚有人开始计分，请刷新看板后重试');
    }
    await tx.round.deleteMany({ where: { id: { in: pendingIds } } });
    await persistScheduleRounds(tx, activityId, vm.rounds, settings);
  });

  return getBoard(prisma, activityId);
}

/**
 * 追加下一轮（或 N 轮）：保留全部已有轮次历史，支持墨式按当前实时积分排下一轮与打嗨后加轮
 */
export async function appendNextRounds(
  prisma: PrismaClient,
  activityId: number,
  hostId: number,
  req: NextRoundReq,
): Promise<BoardVM> {
  const activity = await prisma.activity.findUnique({ where: { id: activityId } });
  if (!activity) throw Errors.notFound('活动不存在');
  if (activity.hostId !== hostId) throw Errors.forbidden('仅局长可操作');
  if (activity.status !== ActivityStatus.ONGOING && activity.status !== ActivityStatus.SIGNUP) {
    throw Errors.badRequest('活动已结束或取消，无法追加轮次');
  }

  const addRounds = Math.min(10, Math.max(1, Math.floor(req.addRounds ?? 1)));
  const allRounds = await prisma.round.findMany({
    where: { activityId },
    include: { matches: { include: { players: true }, orderBy: { courtNo: 'asc' } } },
    orderBy: { index: 'asc' },
  });
  if (allRounds.length === 0) throw Errors.badRequest('请先完成初始分组');
  if (allRounds.length + addRounds > 30) throw Errors.badRequest('总轮数最多 30 轮');

  const uniqueIds = [...new Set(req.participantIds)];
  const allParts = await prisma.participant.findMany({ where: { activityId }, include: { user: true } });
  const partMap = new Map(allParts.map((p) => [p.id, p]));
  const activeParts = uniqueIds.map((id) => partMap.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  if (activeParts.length !== uniqueIds.length) throw Errors.badRequest('参赛者列表含非法 id');

  const lastRound = allRounds[allRounds.length - 1];
  const playType = lastRound.playType as PlayType;
  const mode = lastRound.mode as GroupMode;
  const rotation = (lastRound.rotation as RotationKind | null) ?? undefined;
  const perCourt = perCourtOf(playType);
  if (activeParts.length < perCourt) throw Errors.badRequest(`参赛者不足，至少需要 ${perCourt} 人`);

  const useLadder = mode === GroupMode.BALANCED && req.useLadder !== false;
  const activePlayers = toEnginePlayers(activeParts, useLadder);
  const allHistoryPlayers = toEnginePlayers(allParts, useLadder);
  const history = buildHistoryFromRounds(allHistoryPlayers, dbRoundsToEngineRounds(allRounds));
  const standings =
    mode === GroupMode.ROTATION && rotation === RotationKind.MEXICANO ? buildLiveStandings(allRounds) : undefined;

  const settings: GroupingSettings = {
    playType,
    mode,
    rotation,
    courtCount: activity.courtCount,
    rounds: addRounds,
    mixedDoubles: activity.mixedDoubles,
    balanceStyle: req.balanceStyle ?? 'TIERED',
    lockedPairs: req.lockedPairs,
    prioritizeLate: req.prioritizeLate ?? true,
    useLadder,
    seed: req.seed ?? Date.now() % 100000,
  };

  const nextSchedule = generateNextRounds(
    activePlayers,
    { ...settings, standings },
    history,
    lastRound.index + 1,
  );
  const pmap = new Map<number, ParticipantVM>(activeParts.map((p) => [p.id, toParticipantVM(p)]));
  const vm = engineToScheduleVM(nextSchedule, settings, pmap);

  await prisma.$transaction(async (tx) => {
    await persistScheduleRounds(tx, activityId, vm.rounds, settings);
    if (activity.status === ActivityStatus.SIGNUP) {
      await tx.activity.update({ where: { id: activityId }, data: { status: ActivityStatus.ONGOING } });
    }
  });

  return getBoard(prisma, activityId);
}
