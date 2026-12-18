import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { GroupMode, PlayType, RotationKind } from '@badminton/shared';
import { ok } from '../../lib/response';
import { currentUserId } from '../../plugins/auth';
import {
  appendNextRounds,
  confirmGrouping,
  previewGrouping,
  replanRemainingRounds,
} from './service';

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const BalanceStyleSchema = z.enum(['TIERED', 'MIXED_ALL']).optional();
const LockedPairsSchema = z.array(z.tuple([z.number().int().positive(), z.number().int().positive()])).max(50).optional();

const PreviewBody = z.object({
  // 上限防异常请求把同步计算的分组引擎拖慢
  participantIds: z.array(z.number().int().positive()).min(2).max(200),
  playType: z.nativeEnum(PlayType),
  mode: z.nativeEnum(GroupMode),
  rotation: z.nativeEnum(RotationKind).optional(),
  courtCount: z.number().int().min(1).max(20),
  rounds: z.number().int().min(1).max(30),
  mixedDoubles: z.boolean().optional(),
  balanceStyle: BalanceStyleSchema,
  lockedPairs: LockedPairsSchema,
  prioritizeLate: z.boolean().optional(),
  useLadder: z.boolean().optional(),
  seed: z.number().int().optional(),
});

const ReplanBody = z.object({
  participantIds: z.array(z.number().int().positive()).min(2).max(200),
  balanceStyle: BalanceStyleSchema,
  lockedPairs: LockedPairsSchema,
  prioritizeLate: z.boolean().optional(),
  useLadder: z.boolean().optional(),
  seed: z.number().int().optional(),
});

const NextRoundBody = z.object({
  participantIds: z.array(z.number().int().positive()).min(2).max(200),
  addRounds: z.number().int().min(1).max(10).optional(),
  balanceStyle: BalanceStyleSchema,
  lockedPairs: LockedPairsSchema,
  prioritizeLate: z.boolean().optional(),
  useLadder: z.boolean().optional(),
  seed: z.number().int().optional(),
});

// 确认时回传 preview 产出的 schedule（结构化校验从宽，核心字段必校）
const ConfirmBody = z.object({
  schedule: z.object({
    settings: z.object({
      playType: z.nativeEnum(PlayType),
      mode: z.nativeEnum(GroupMode),
      rotation: z.nativeEnum(RotationKind).optional(),
      courtCount: z.number().int(),
      rounds: z.number().int(),
      mixedDoubles: z.boolean().optional(),
      balanceStyle: BalanceStyleSchema,
      lockedPairs: LockedPairsSchema,
      prioritizeLate: z.boolean().optional(),
      useLadder: z.boolean().optional(),
      seed: z.number().int().optional(),
    }),
    rounds: z.array(
      z.object({
        index: z.number().int(),
        byeParticipantIds: z.array(z.number().int()),
        matches: z.array(
          z.object({
            courtNo: z.number().int(),
            teamA: z.object({ participants: z.array(z.object({ id: z.number().int() })) }),
            teamB: z.object({ participants: z.array(z.object({ id: z.number().int() })) }),
          }),
        ),
      }),
    ),
    metrics: z.any(),
  }),
});

export default async function groupingRoutes(app: FastifyInstance) {
  app.post('/activities/:id/grouping/preview', { preHandler: app.authenticate }, async (req) => {
    const uid = currentUserId(req);
    const { id } = IdParam.parse(req.params);
    const body = PreviewBody.parse(req.body);
    return ok(await previewGrouping(app.prisma, id, uid, body));
  });

  app.post('/activities/:id/grouping/confirm', { preHandler: app.authenticate }, async (req) => {
    const uid = currentUserId(req);
    const { id } = IdParam.parse(req.params);
    const { schedule } = ConfirmBody.parse(req.body);
    return ok(await confirmGrouping(app.prisma, id, uid, schedule as never));
  });

  app.post('/activities/:id/grouping/replan', { preHandler: app.authenticate }, async (req) => {
    const uid = currentUserId(req);
    const { id } = IdParam.parse(req.params);
    const body = ReplanBody.parse(req.body);
    return ok(await replanRemainingRounds(app.prisma, id, uid, body));
  });

  app.post('/activities/:id/grouping/next-round', { preHandler: app.authenticate }, async (req) => {
    const uid = currentUserId(req);
    const { id } = IdParam.parse(req.params);
    const body = NextRoundBody.parse(req.body);
    return ok(await appendNextRounds(app.prisma, id, uid, body));
  });
}
