import {
  ActivityStatus,
  GroupMode,
  MatchStatus,
  PlayType,
  RATING_MAX,
  RATING_MIN,
  SkillLevel,
  Team,
  levelBaseRating,
  teamEffectiveRating,
} from '@badminton/shared';

export interface RatingPlayerInput {
  userId: number | null;
  level: SkillLevel;
}

export interface RatingMatchInput {
  id: number;
  roundIndex: number;
  mode: GroupMode;
  playType: PlayType;
  status: MatchStatus;
  activityStatus: ActivityStatus;
  scoreA: number | null;
  scoreB: number | null;
  winner: Team | null;
  finishedAt?: Date | null;
  createdAt: Date;
  teamA: RatingPlayerInput[];
  teamB: RatingPlayerInput[];
}

export interface ComputedUserRating {
  rating: number;
  ratedGames: number;
  seedLevel: SkillLevel;
}

export interface ComputeRatingsResult {
  ratings: Map<number, ComputedUserRating>;
  ratedMatches: number;
}

/**
 * 判断对局是否计入天梯分：
 * 仅统计非取消活动下「智能平衡」模式、已完赛且分出胜负、人数满编（2v2 / 1v1）且至少有 1 名真人的对局。
 */
export function isRatableMatch(m: RatingMatchInput): boolean {
  if (m.activityStatus === ActivityStatus.CANCELLED) return false;
  if (m.mode !== GroupMode.BALANCED) return false;
  if (m.status !== MatchStatus.FINISHED) return false;
  if (m.scoreA == null || m.scoreB == null || m.scoreA === m.scoreB) return false;
  if (m.winner !== Team.A && m.winner !== Team.B) return false;

  const teamSize = m.playType === PlayType.DOUBLES ? 2 : 1;
  if (m.teamA.length !== teamSize || m.teamB.length !== teamSize) return false;

  const seenUserIds = new Set<number>();
  let realUsers = 0;
  for (const p of [...m.teamA, ...m.teamB]) {
    if (p.userId != null) {
      if (seenUserIds.has(p.userId)) return false;
      seenUserIds.add(p.userId);
      realUsers += 1;
    }
  }
  return realUsers > 0;
}

function matchReplayTime(m: RatingMatchInput): number {
  return (m.finishedAt ?? m.createdAt).getTime();
}

/**
 * 确定性全量重放计算所有真人的天梯分（单双打共用）。
 */
export function computeAllRatings(
  matches: RatingMatchInput[],
  existingSeedLevels?: ReadonlyMap<number, SkillLevel>,
): ComputeRatingsResult {
  const ratable = matches
    .filter(isRatableMatch)
    .sort((a, b) => matchReplayTime(a) - matchReplayTime(b) || a.roundIndex - b.roundIndex || a.id - b.id);

  const state = new Map<number, { rating: number; ratedGames: number; seedLevel: SkillLevel }>();

  const ensurePlayer = (p: RatingPlayerInput) => {
    if (p.userId == null) return null;
    let st = state.get(p.userId);
    if (!st) {
      const seedLevel = existingSeedLevels?.get(p.userId) ?? p.level;
      st = { rating: levelBaseRating(seedLevel), ratedGames: 0, seedLevel };
      state.set(p.userId, st);
    }
    return st;
  };

  for (const m of ratable) {
    const isSingles = m.playType === PlayType.SINGLES;
    const teamARatings = m.teamA.map((p) => {
      const st = ensurePlayer(p);
      return st ? st.rating : levelBaseRating(p.level);
    });
    const teamBRatings = m.teamB.map((p) => {
      const st = ensurePlayer(p);
      return st ? st.rating : levelBaseRating(p.level);
    });

    const rA = teamEffectiveRating(teamARatings, isSingles);
    const rB = teamEffectiveRating(teamBRatings, isSingles);
    const expectedA = 1 / (1 + Math.pow(10, (rB - rA) / 400));
    const actualA = m.scoreA! > m.scoreB! ? 1 : 0;

    const diff = Math.abs(m.scoreA! - m.scoreB!);
    const winnerScore = Math.max(m.scoreA!, m.scoreB!, 1);
    const mov = 1 + Math.min(0.4, (diff / winnerScore) * 0.4);
    const hasGuest = [...m.teamA, ...m.teamB].some((p) => p.userId == null);
    const guestFactor = hasGuest ? 0.7 : 1.0;

    const applyDelta = (team: RatingPlayerInput[], sign: 1 | -1) => {
      for (const p of team) {
        if (p.userId == null) continue;
        const st = state.get(p.userId)!;
        const k = st.ratedGames < 10 ? 36 : 20;
        const delta = k * mov * guestFactor * (actualA - expectedA) * sign;
        st.rating += delta;
        st.ratedGames += 1;
      }
    };

    applyDelta(m.teamA, 1);
    applyDelta(m.teamB, -1);
  }

  const ratings = new Map<number, ComputedUserRating>();
  for (const [uid, st] of state) {
    const rounded = Math.max(RATING_MIN, Math.min(RATING_MAX, Math.round(st.rating)));
    ratings.set(uid, {
      rating: rounded,
      ratedGames: st.ratedGames,
      seedLevel: st.seedLevel,
    });
  }

  return { ratings, ratedMatches: ratable.length };
}
