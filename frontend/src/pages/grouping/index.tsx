import { useState, useCallback, useMemo, useRef } from 'react';
import { View, Text, ScrollView, Picker, Switch } from '@tarojs/components';
import Taro, { useRouter, useDidShow } from '@tarojs/taro';
import {
  PlayType,
  GroupMode,
  RotationKind,
  Gender,
  SkillLevel,
  courtLabel,
  effectiveTeamStrength,
  ladderEffectiveWeight,
  playerEffectiveWeight,
  type BalanceStyle,
  type ParticipantVM,
  type GroupingScheduleVM,
  type MatchVM,
  type MatchTeamVM,
} from '@badminton/shared';
import { api } from '../../services/endpoints';
import { toastError } from '../../services/api';
import { Avatar, Tag, PrimaryButton, Empty, PageFrame } from '../../components';
import { playTypeText } from '../../utils/format';
import './index.scss';

const COURT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const ROUND_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const clampCourt = (n: number) => Math.min(12, Math.max(1, n));

const STEPS = ['配置确认', '预览微调'];

const MIN_PER_ROUND = 17;
function estimateRounds(startIso?: string | null, endIso?: string | null) {
  if (!startIso || !endIso) return null;
  const durMin = Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000);
  if (!(durMin > 0)) return null;
  const clamp = (n: number) => Math.min(12, Math.max(1, n));
  return {
    durMin,
    suggested: clamp(Math.round(durMin / MIN_PER_ROUND)),
    lo: clamp(Math.floor(durMin / 20)),
    hi: clamp(Math.floor(durMin / 15)),
  };
}

const MODE_DESC: Record<string, string> = {
  BALANCED: '按水平把每片场地两队配得势均力敌；同级内结合天梯分微调。',
  AMERICANO: '每轮系统换搭档与对手、尽量不重复，个人积分累计，适合多认识人。',
  MEXICANO: '按当前积分动态配对、强弱搭配，越打越平衡刺激，适合个人天梯。',
};

function isSameSexPair(ps: ParticipantVM[]): boolean {
  if (ps.length !== 2) return false;
  const g0 = ps[0].gender;
  const g1 = ps[1].gender;
  return (g0 === Gender.MALE && g1 === Gender.MALE) || (g0 === Gender.FEMALE && g1 === Gender.FEMALE);
}

function teamStrengthOf(ps: ParticipantVM[], isSingles: boolean, withLadder: boolean): number {
  return effectiveTeamStrength(
    ps.map((p) =>
      withLadder
        ? ladderEffectiveWeight(
            p.level as SkillLevel,
            p.isGuest ? null : (p.rating ?? null),
            p.isGuest ? 0 : (p.ratedGames ?? 0),
          )
        : playerEffectiveWeight(p.level as SkillLevel, 0),
    ),
    isSingles || ps.length <= 1,
  );
}

export default function Grouping() {
  const router = useRouter();
  const id = Number(router.params.id);

  // 压缩为两步向导：1=配置确认（默认折叠继承项）；2=预览微调
  const [step, setStep] = useState(1);
  const [expandInherit, setExpandInherit] = useState(false);
  const [expandLocks, setExpandLocks] = useState(false);

  const [participants, setParticipants] = useState<ParticipantVM[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [loaded, setLoaded] = useState(false);

  const [playType, setPlayType] = useState<PlayType>(PlayType.DOUBLES);
  const [mode, setMode] = useState<GroupMode>(GroupMode.BALANCED);
  const [rotation, setRotation] = useState<RotationKind>(RotationKind.AMERICANO);
  const [balanceStyle, setBalanceStyle] = useState<BalanceStyle>('TIERED');
  const [useLadder, setUseLadder] = useState(true);
  const [courtCount, setCourtCount] = useState(3);
  const [rounds, setRounds] = useState(6);
  const [lockedPairs, setLockedPairs] = useState<[number, number][]>([]);
  const [lockDraftPick, setLockDraftPick] = useState<number | null>(null);

  const [actStart, setActStart] = useState<string>('');
  const [actEnd, setActEnd] = useState<string | null>(null);
  const [courtLabels, setCourtLabels] = useState<string | null>(null);
  const [mixedDoubles, setMixedDoubles] = useState(false);
  const seededRef = useRef(false);

  const [schedule, setSchedule] = useState<GroupingScheduleVM | null>(null);
  const [activeRound, setActiveRound] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [seed, setSeed] = useState(1);
  const [generating, setGenerating] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, activity] = await Promise.all([api.listParticipants(id), api.getActivity(id)]);
      setParticipants(list);
      setSelected((prev) => (prev.size === 0 ? new Set(list.map((p) => p.id)) : prev));
      setActStart(activity.startAt);
      setActEnd(activity.endAt);
      setCourtLabels(activity.courtLabels ?? null);
      if (!seededRef.current) {
        seededRef.current = true;
        setPlayType(activity.playType);
        setMode(activity.defaultMode ?? GroupMode.BALANCED);
        setCourtCount(clampCourt(activity.courtCount));
        setMixedDoubles(activity.mixedDoubles ?? false);
        const est = estimateRounds(activity.startAt, activity.endAt);
        if (est) setRounds(est.suggested);
      }
    } catch (e) {
      toastError(e);
    } finally {
      setLoaded(true);
    }
  }, [id]);

  useDidShow(() => {
    load();
  });

  const pMap = useMemo(() => {
    const m = new Map<number, ParticipantVM>();
    participants.forEach((p) => m.set(p.id, p));
    return m;
  }, [participants]);

  const selectedList = useMemo(() => participants.filter((p) => selected.has(p.id)), [participants, selected]);
  const roundEst = useMemo(() => estimateRounds(actStart, actEnd), [actStart, actEnd]);
  const perCourt = playType === PlayType.DOUBLES ? 4 : 2;
  const activeLockedPairs = useMemo(
    () =>
      playType === PlayType.DOUBLES
        ? lockedPairs.filter(([a, b]) => selected.has(a) && selected.has(b))
        : [],
    [playType, lockedPairs, selected],
  );

  const toggleSelect = (pid: number) => {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(pid)) n.delete(pid);
      else n.add(pid);
      return n;
    });
  };

  const lockedIdSet = useMemo(() => {
    const s = new Set<number>();
    lockedPairs.forEach(([a, b]) => {
      s.add(a);
      s.add(b);
    });
    return s;
  }, [lockedPairs]);

  const onTapLockPlayer = (pid: number) => {
    if (lockedIdSet.has(pid)) {
      setLockedPairs((pairs) => pairs.filter(([a, b]) => a !== pid && b !== pid));
      if (lockDraftPick === pid) setLockDraftPick(null);
      return;
    }
    if (lockDraftPick == null) {
      setLockDraftPick(pid);
      return;
    }
    if (lockDraftPick === pid) {
      setLockDraftPick(null);
      return;
    }
    setLockedPairs((pairs) => [...pairs, [lockDraftPick, pid]]);
    setLockDraftPick(null);
  };

  const runPreview = useCallback(
    async (nextSeed: number) => {
      if (generating) return;
      if (selectedList.length < perCourt) {
        Taro.showToast({ title: `参赛人数不足，至少 ${perCourt} 人`, icon: 'none' });
        return;
      }
      setGenerating(true);
      try {
        const sc = await api.previewGrouping(id, {
          participantIds: selectedList.map((p) => p.id),
          playType,
          mode,
          rotation: mode === GroupMode.ROTATION ? rotation : undefined,
          courtCount,
          rounds,
          mixedDoubles: playType === PlayType.DOUBLES ? mixedDoubles : false,
          balanceStyle: mode === GroupMode.BALANCED ? balanceStyle : undefined,
          useLadder: mode === GroupMode.BALANCED ? useLadder : undefined,
          lockedPairs: activeLockedPairs.length ? activeLockedPairs : undefined,
          seed: nextSeed,
        });
        setSchedule(sc);
        setActiveRound(0);
        setPicked(null);
        setStep(2);
      } catch (e) {
        toastError(e);
      } finally {
        setGenerating(false);
      }
    },
    [
      generating,
      id,
      selectedList,
      perCourt,
      playType,
      mode,
      rotation,
      courtCount,
      rounds,
      mixedDoubles,
      balanceStyle,
      useLadder,
      activeLockedPairs,
    ],
  );

  const onGenerate = () => {
    setSeed(1);
    void runPreview(1);
  };
  const onRegenerate = () => {
    const next = seed + 1;
    setSeed(next);
    void runPreview(next);
  };

  // 手动换位后即时重算受影响场次的战力/实力差及全局 mixedViolations/avgStrengthGap
  const swapInRound = (sc: GroupingScheduleVM, roundIdx: number, a: number, b: number): GroupingScheduleVM => {
    const round = sc.rounds[roundIdx];
    if (!round) return sc;
    const isSingles = round.playType === PlayType.SINGLES;
    const withLadder = sc.settings.mode === GroupMode.BALANCED && sc.settings.useLadder !== false;
    const replace = (x: number) => (x === a ? b : x === b ? a : x);
    const mapTeam = (t: MatchTeamVM): MatchTeamVM => {
      const participantsNext = t.participants.map((p) => (p.id === a ? pMap.get(b)! : p.id === b ? pMap.get(a)! : p));
      return {
        ...t,
        participants: participantsNext,
        strength: teamStrengthOf(participantsNext, isSingles, withLadder),
      };
    };
    const newRound = {
      ...round,
      matches: round.matches.map((m): MatchVM => {
        const teamA = mapTeam(m.teamA);
        const teamB = mapTeam(m.teamB);
        return {
          ...m,
          teamA,
          teamB,
          strengthGap: Math.round(Math.abs(teamA.strength - teamB.strength) * 10) / 10,
        };
      }),
      byeParticipantIds: round.byeParticipantIds.map(replace),
    };
    const newRounds = sc.rounds.slice();
    newRounds[roundIdx] = newRound;

    let totalGap = 0;
    let totalMatches = 0;
    let mixedViols = 0;
    const isMixed = Boolean(sc.settings.mixedDoubles && sc.settings.playType === PlayType.DOUBLES);
    for (const r of newRounds) {
      for (const m of r.matches) {
        totalMatches++;
        totalGap += m.strengthGap;
        if (isMixed) {
          if (isSameSexPair(m.teamA.participants)) mixedViols++;
          if (isSameSexPair(m.teamB.participants)) mixedViols++;
        }
      }
    }
    return {
      ...sc,
      rounds: newRounds,
      metrics: {
        ...sc.metrics,
        mixedViolations: mixedViols,
        avgStrengthGap: totalMatches ? Math.round((totalGap / totalMatches) * 100) / 100 : 0,
      },
    };
  };

  const onTapPlayer = (pid: number) => {
    if (!schedule) return;
    if (picked === null) {
      setPicked(pid);
      return;
    }
    if (picked === pid) {
      setPicked(null);
      return;
    }
    setSchedule(swapInRound(schedule, activeRound, picked, pid));
    setPicked(null);
    Taro.showToast({ title: '已换位', icon: 'none' });
  };

  const onConfirm = async () => {
    if (!schedule || confirming) return;
    setConfirming(true);
    try {
      await api.confirmGrouping(id, schedule);
      Taro.redirectTo({ url: `/pages/board/index?id=${id}` });
    } catch (e) {
      toastError(e);
      setConfirming(false);
    }
  };

  const round = schedule?.rounds[activeRound];
  const byeNames = (round?.byeParticipantIds ?? [])
    .map((bid) => pMap.get(bid))
    .filter((p): p is ParticipantVM => !!p);

  const mixedActive = playType === PlayType.DOUBLES && mixedDoubles;
  const mixedViolations = schedule?.metrics.mixedViolations ?? 0;

  const teamCells = (team: MatchTeamVM, side: 'a' | 'b') =>
    team.participants.map((p) => {
      const on = picked === p.id;
      const showCellRating = mode === GroupMode.BALANCED && !p.isGuest && p.rating != null && (p.ratedGames ?? 0) > 0;
      return (
        <View
          key={p.id}
          className={`gp-court__cell gp-court__cell--${side} ${on ? 'gp-court__cell--on' : ''}`}
          onClick={() => onTapPlayer(p.id)}
        >
          <Avatar name={p.displayName} src={p.avatarUrl} size={20} />
          <View className="gp-court__meta">
            <Text className="gp-court__name">{p.displayName}</Text>
            {showCellRating ? <Text className="gp-court__rating num">{p.rating}</Text> : null}
          </View>
        </View>
      );
    });

  const stepBar = (
    <View className="gp__steps">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const canTap = n === 1 || (n === 2 && schedule != null);
        const state = step === n ? 'cur' : step > n ? 'done' : '';
        return (
          <View
            key={label}
            className="gp__step-wrap"
            onClick={() => {
              if (canTap) {
                setStep(n);
                setPicked(null);
              }
            }}
          >
            <Text className={`gp__step ${state ? `gp__step--${state}` : ''}`}>
              {n}. {label}
            </Text>
            {i < STEPS.length - 1 ? <Text className="gp__sep">›</Text> : null}
          </View>
        );
      })}
    </View>
  );

  const barNode = (
    <View className="gp__bar">
      {step === 1 ? (
        <View className="gp__bar-r">
          <PrimaryButton
            text="生成赛程"
            disabled={generating || selectedList.length < perCourt}
            loading={generating}
            onClick={onGenerate}
          />
        </View>
      ) : (
        <>
          <View className="gp__bar-l">
            <PrimaryButton
              text="重新生成"
              variant="outline"
              disabled={generating || confirming}
              loading={generating}
              onClick={onRegenerate}
            />
          </View>
          <View className="gp__bar-r">
            <PrimaryButton
              text="确认开打"
              disabled={confirming || generating}
              loading={confirming}
              onClick={onConfirm}
            />
          </View>
        </>
      )}
    </View>
  );

  if (!loaded) {
    return (
      <PageFrame title="分组排兵" subHeader={stepBar}>
        <View className="gp__loading">
          <Empty text="加载参赛名单…" />
        </View>
      </PageFrame>
    );
  }

  return (
    <PageFrame title="分组排兵" subHeader={stepBar} footer={barNode}>
      <View className="gp__inner">
        {/* ===== 步骤 1：配置确认（默认折叠已继承的人数/玩法/场地，专注选模式与轮数） ===== */}
        {step === 1 ? (
          participants.length === 0 ? (
            <View className="gp__gen">
              <Empty text="还没有已签到的参赛者" hint="先回签到页确认到场名单，再来分组" />
            </View>
          ) : (
            <>
              <View className="gp-inherit" onClick={() => setExpandInherit((v) => !v)}>
                <View className="gp-inherit__main">
                  <Text className="gp-inherit__title">已继承现场参数</Text>
                  <Text className="gp-inherit__val">
                    {selectedList.length} 人 · {playTypeText(playType)} · {courtCount} 片场地
                    {mixedActive ? ' · 混双' : ''}
                  </Text>
                </View>
                <Text className="gp-inherit__act">{expandInherit ? '收起 ▲' : '展开调整 ▼'}</Text>
              </View>

              {expandInherit ? (
                <View className="gp-inherit__panel">
                  <Text className="gp__label">参赛名单（点击头像排除未上场）</Text>
                  <View className="gp-pick">
                    {participants.map((p) => {
                      const on = selected.has(p.id);
                      return (
                        <View
                          key={p.id}
                          className={`gp-pick__item ${on ? 'gp-pick__item--on' : 'gp-pick__item--off'}`}
                          onClick={() => toggleSelect(p.id)}
                        >
                          <Avatar name={p.displayName} src={p.avatarUrl} size={40} ring={on} />
                          <Text className="gp-pick__name">{p.displayName}</Text>
                          {!p.isGuest && p.rating != null && (p.ratedGames ?? 0) > 0 ? (
                            <Text className="gp-pick__rating num">{p.level}·{p.rating}</Text>
                          ) : null}
                          {p.isGuest ? <Text className="gp-pick__guest">临时</Text> : null}
                          {on ? <View className="gp-pick__tick">✓</View> : null}
                        </View>
                      );
                    })}
                  </View>

                  <Text className="gp__label gp__label--mt">玩法与场地</Text>
                  <View className="gp-seg">
                    <View
                      className={`gp-seg__item ${playType === PlayType.DOUBLES ? 'gp-seg__item--on' : ''}`}
                      onClick={() => setPlayType(PlayType.DOUBLES)}
                    >
                      双打 <Text className="gp-seg__sub num">2v2</Text>
                    </View>
                    <View
                      className={`gp-seg__item ${playType === PlayType.SINGLES ? 'gp-seg__item--on' : ''}`}
                      onClick={() => setPlayType(PlayType.SINGLES)}
                    >
                      单打 <Text className="gp-seg__sub num">1v1</Text>
                    </View>
                  </View>
                  <View className="gp__settings">
                    <Picker
                      className="gp__picker"
                      mode="selector"
                      range={COURT_OPTIONS}
                      value={Math.max(0, COURT_OPTIONS.indexOf(courtCount))}
                      onChange={(e) => setCourtCount(COURT_OPTIONS[Number(e.detail.value)])}
                    >
                      <View className="gp-stat">
                        <Text className="gp-stat__k">可用场地数</Text>
                        <Text className="gp-stat__v num">{courtCount} 片</Text>
                      </View>
                    </Picker>
                  </View>
                </View>
              ) : null}

              <View className="gp-step-head">
                <Text className="gp-step-head__t">分组模式与轮数</Text>
                <Text className="gp-step-head__hint">每片场地需 {perCourt} 人，当前已选 {selectedList.length} 人</Text>
              </View>

              <View className="gp-seg">
                <View
                  className={`gp-seg__item gp-seg__item--dark ${mode === GroupMode.BALANCED ? 'gp-seg__item--on-dark' : ''}`}
                  onClick={() => setMode(GroupMode.BALANCED)}
                >
                  智能平衡
                </View>
                <View
                  className={`gp-seg__item gp-seg__item--dark ${mode === GroupMode.ROTATION ? 'gp-seg__item--on-dark' : ''}`}
                  onClick={() => setMode(GroupMode.ROTATION)}
                >
                  自动轮转
                </View>
              </View>

              {mode === GroupMode.BALANCED && courtCount > 1 ? (
                <View className="gp-seg gp-seg--sub">
                  <View
                    className={`gp-seg__item ${balanceStyle === 'TIERED' ? 'gp-seg__item--on' : ''}`}
                    onClick={() => setBalanceStyle('TIERED')}
                  >
                    同水平同场
                  </View>
                  <View
                    className={`gp-seg__item ${balanceStyle === 'MIXED_ALL' ? 'gp-seg__item--on' : ''}`}
                    onClick={() => setBalanceStyle('MIXED_ALL')}
                  >
                    全场强弱混配
                  </View>
                </View>
              ) : null}

              {mode === GroupMode.ROTATION ? (
                <View className="gp-seg gp-seg--sub">
                  <View
                    className={`gp-seg__item ${rotation === RotationKind.AMERICANO ? 'gp-seg__item--on' : ''}`}
                    onClick={() => setRotation(RotationKind.AMERICANO)}
                  >
                    美式 <Text className="gp-seg__sub">Americano</Text>
                  </View>
                  <View
                    className={`gp-seg__item ${rotation === RotationKind.MEXICANO ? 'gp-seg__item--on' : ''}`}
                    onClick={() => setRotation(RotationKind.MEXICANO)}
                  >
                    墨式 <Text className="gp-seg__sub">Mexicano</Text>
                  </View>
                </View>
              ) : null}

              <View className="gp-desc">
                <Text className="gp-desc__txt">
                  {mode === GroupMode.BALANCED ? MODE_DESC.BALANCED : MODE_DESC[rotation]}
                </Text>
              </View>

              {mode === GroupMode.BALANCED ? (
                <View className="gp-toggle">
                  <Text className="gp-toggle__label">天梯同级微调</Text>
                  <Switch
                    checked={useLadder}
                    color="#16a34a"
                    onChange={(e) => setUseLadder(Boolean(e.detail.value))}
                  />
                </View>
              ) : null}

              <View className="gp__settings">
                <Picker
                  className="gp__picker"
                  mode="selector"
                  range={ROUND_OPTIONS}
                  value={Math.max(0, ROUND_OPTIONS.indexOf(rounds))}
                  onChange={(e) => setRounds(ROUND_OPTIONS[Number(e.detail.value)])}
                >
                  <View className="gp-stat">
                    <Text className="gp-stat__k">总轮数</Text>
                    <Text className="gp-stat__v num">{rounds} 轮</Text>
                  </View>
                </Picker>
              </View>

              {roundEst ? (
                <Text className="gp-note">
                  本局约 {(roundEst.durMin / 60).toFixed(1)} 小时，建议
                  {roundEst.lo === roundEst.hi ? ` ${roundEst.lo} ` : ` ${roundEst.lo}–${roundEst.hi} `}
                  轮（可点击上方切换）。
                </Text>
              ) : null}

              {playType === PlayType.DOUBLES && selectedList.length >= 4 ? (
                <View className="gp-locks">
                  <View className="gp-locks__head" onClick={() => setExpandLocks((v) => !v)}>
                    <Text className="gp-locks__title">
                      固定搭档（选填{activeLockedPairs.length ? ` · 已配 ${activeLockedPairs.length} 对` : ''}）
                    </Text>
                    <Text className="gp-locks__act">{expandLocks ? '收起 ▲' : '设置 ▼'}</Text>
                  </View>
                  {expandLocks ? (
                    <View className="gp-locks__body">
                      <Text className="gp-locks__hint">
                        {lockDraftPick != null
                          ? `已选「${pMap.get(lockDraftPick)?.displayName}」，再点另一位组成固搭`
                          : '依次点选两位球友设为固搭（同场尽量同队）；点已配对成员可取消'}
                      </Text>
                      <View className="gp-locks__chips">
                        {selectedList.map((p) => {
                          const isDraft = lockDraftPick === p.id;
                          const isLocked = lockedIdSet.has(p.id);
                          return (
                            <View
                              key={p.id}
                              className={`gp-locks__chip ${
                                isDraft ? 'gp-locks__chip--pick' : isLocked ? 'gp-locks__chip--on' : ''
                              }`}
                              onClick={() => onTapLockPlayer(p.id)}
                            >
                              {p.displayName}
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </>
          )
        ) : null}

        {/* ===== 步骤 2：预览 + 微调 ===== */}
        {step === 2 && schedule ? (
          <>
            <View className="gp-metrics">
              <View className="gp-metrics__cell">
                <Text className="gp-metrics__v num">{schedule.metrics.rounds}</Text>
                <Text className="gp-metrics__k">轮</Text>
              </View>
              <View className="gp-metrics__line" />
              <View className="gp-metrics__cell">
                <Text className="gp-metrics__v num">{schedule.metrics.totalMatches}</Text>
                <Text className="gp-metrics__k">总场次</Text>
              </View>
              <View className="gp-metrics__line" />
              <View className="gp-metrics__cell">
                <Text className="gp-metrics__v num">
                  {schedule.metrics.appearancesMin === schedule.metrics.appearancesMax
                    ? schedule.metrics.appearancesMin
                    : `${schedule.metrics.appearancesMin}–${schedule.metrics.appearancesMax}`}
                </Text>
                <Text className="gp-metrics__k">人均场次</Text>
              </View>
              <View className="gp-metrics__line" />
              <View className="gp-metrics__cell">
                <Text className="gp-metrics__v num">{schedule.metrics.byePerRound}</Text>
                <Text className="gp-metrics__k">轮空/轮</Text>
              </View>
            </View>

            {mixedActive ? (
              <View className={`gp-mixed ${mixedViolations > 0 ? 'gp-mixed--warn' : 'gp-mixed--ok'}`}>
                <Text className="gp-mixed__txt">
                  {mixedViolations > 0
                    ? `混双：${mixedViolations} 队因性别人数不足无法满足男女搭配，可手动换位调整`
                    : '混双已满足：每队均为男女搭配'}
                </Text>
              </View>
            ) : null}

            <ScrollView scrollX className="gp-rounds">
              {schedule.rounds.map((r, i) => (
                <View
                  key={r.index}
                  className={`gp-rounds__chip ${i === activeRound ? 'gp-rounds__chip--on' : ''}`}
                  onClick={() => {
                    setActiveRound(i);
                    setPicked(null);
                  }}
                >
                  <Text className="num">R{r.index}</Text>
                </View>
              ))}
            </ScrollView>

            <View className="gp-roundhead">
              <Text className="gp-roundhead__t">第 {activeRound + 1} 轮对阵</Text>
              <Text className="gp-roundhead__hint">选中一人再点另一人（含轮空席）即可换位</Text>
            </View>

            <View className="gp-court">
              {round && round.matches.length > 0 ? (
                round.matches.map((m) => (
                  <View key={String(m.id)} className="gp-court__match">
                    <View className="gp-court__row">
                      <Text className="gp-court__court">场地 {courtLabel(courtLabels, m.courtNo)}</Text>
                      {mode === GroupMode.BALANCED ? (
                        <Tag text={`实力差 ${m.strengthGap}`} tone="success" />
                      ) : null}
                    </View>
                    <View className="gp-court__teams">
                      <View className="gp-court__team">{teamCells(m.teamA, 'a')}</View>
                      <Text className="gp-court__vs num">VS</Text>
                      <View className="gp-court__team">{teamCells(m.teamB, 'b')}</View>
                    </View>
                  </View>
                ))
              ) : (
                <Text className="gp-court__none">本轮无对阵</Text>
              )}
            </View>

            {byeNames.length > 0 ? (
              <View className="gp-bye">
                <Text className="gp-bye__tag">轮空</Text>
                <Text className="gp-bye__txt">本轮 {byeNames.length} 人休息</Text>
                <View className="gp-bye__list">
                  {byeNames.map((p) => {
                    const on = picked === p.id;
                    return (
                      <View
                        key={p.id}
                        className={`gp-bye__item ${on ? 'gp-bye__item--on' : ''}`}
                        onClick={() => onTapPlayer(p.id)}
                      >
                        <Avatar name={p.displayName} src={p.avatarUrl} size={18} />
                        <Text className="gp-bye__name">{p.displayName}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </>
        ) : null}

        <View className="gp__scroll-pad" />
      </View>
    </PageFrame>
  );
}
