import { Prisma } from '@prisma/client';
import type { MatchVM, RoundVM } from '@badminton/shared';
import {
  effectiveTeamStrength,
  GroupMode,
  ladderEffectiveWeight,
  MatchStatus,
  PlayType,
  SkillLevel,
  Team,
  playerEffectiveWeight,
} from '@badminton/shared';
import { toParticipantVM } from '../checkin/mapper';

export const matchInclude = {
  players: { include: { participant: { include: { user: true } } } },
} satisfies Prisma.MatchInclude;

export const roundInclude = {
  matches: { include: matchInclude, orderBy: { courtNo: 'asc' } },
} satisfies Prisma.RoundInclude;

export type MatchWithPlayers = Prisma.MatchGetPayload<{ include: typeof matchInclude }>;
export type RoundWithMatches = Prisma.RoundGetPayload<{ include: typeof roundInclude }>;

export function toMatchVM(
  match: MatchWithPlayers,
  roundIndex: number,
  playType: PlayType = PlayType.DOUBLES,
  useLadder = false,
): MatchVM {
  const a = match.players.filter((p) => p.team === Team.A);
  const b = match.players.filter((p) => p.team === Team.B);
  const isSingles = playType === PlayType.SINGLES;
  const strength = (rows: typeof a) =>
    effectiveTeamStrength(
      rows.map((r) =>
        useLadder
          ? ladderEffectiveWeight(
              r.participant.level as SkillLevel,
              r.participant.isGuest ? null : (r.participant.user?.rating ?? null),
              r.participant.isGuest ? 0 : (r.participant.user?.ratedGames ?? 0),
            )
          : playerEffectiveWeight(r.participant.level as SkillLevel, 0),
      ),
      isSingles || rows.length <= 1,
    );
  const sA = strength(a);
  const sB = strength(b);
  return {
    id: match.id,
    roundIndex,
    courtNo: match.courtNo,
    teamA: { team: Team.A, participants: a.map((p) => toParticipantVM(p.participant)), strength: sA },
    teamB: { team: Team.B, participants: b.map((p) => toParticipantVM(p.participant)), strength: sB },
    strengthGap: Math.round(Math.abs(sA - sB) * 10) / 10,
    status: match.status as MatchStatus,
    scoreA: match.scoreA,
    scoreB: match.scoreB,
    winner: (match.winner as Team | null) ?? null,
  };
}

export function toRoundVM(round: RoundWithMatches): RoundVM {
  const bye = Array.isArray(round.byeJson) ? (round.byeJson as number[]) : [];
  const playType = round.playType as PlayType;
  const useLadder = (round.mode as GroupMode) === GroupMode.BALANCED;
  return {
    index: round.index,
    playType,
    matches: round.matches.map((m) => toMatchVM(m, round.index, playType, useLadder)),
    byeParticipantIds: bye,
  };
}
