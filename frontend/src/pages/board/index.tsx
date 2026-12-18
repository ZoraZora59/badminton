import { Fragment, useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { View, Text, ScrollView } from '@tarojs/components';
import Taro, {
  useRouter,
  useDidShow,
  useDidHide,
  useShareAppMessage,
  useShareTimeline,
} from '@tarojs/taro';
import {
  ActivityStatus,
  DEFAULT_LEVEL,
  Gender,
  MatchStatus,
  PlayType,
  SkillLevel,
  Team,
  courtLabel,
  type BoardVM,
  type RoundVM,
  type MatchVM,
  type ParticipantVM,
} from '@badminton/shared';
import { api } from '../../services/endpoints';
import { toastError } from '../../services/api';
import { useUser } from '../../store/user';
import { px } from '../../utils/px';
import { Avatar, Tag, PrimaryButton, Empty, Icon, GuestSheet, PageFrame } from '../../components';
import './index.scss';

type MyNextVM =
  | {
      kind: 'match';
      roundIdx: number;
      match: MatchVM;
      partners: ParticipantVM[];
      opponents: ParticipantVM[];
      missing: number;
    }
  | { kind: 'bye'; roundIdx: number; next: { roundIdx: number; courtNo: number } | null }
  | { kind: 'done'; played: number }
  | null;

function teamSizeOf(r: RoundVM): number {
  if (r.playType === PlayType.SINGLES) return 1;
  if (r.playType === PlayType.DOUBLES) return 2;
  let max = 0;
  r.matches.forEach((mt) => {
    max = Math.max(max, mt.teamA.participants.length, mt.teamB.participants.length);
  });
  return max;
}

function missingOf(m: MatchVM, onCourt: number, teamSize: number): number {
  if (m.status === MatchStatus.FINISHED) return 0;
  return Math.max(0, teamSize - onCourt);
}

const POLL_INTERVAL_MS = 12_000;

export default function Board() {
  const router = useRouter();
  const id = Number(router.params.id);
  const user = useUser();

  const [board, setBoard] = useState<BoardVM | null>(null);
  const [roster, setRoster] = useState<ParticipantVM[]>([]);
  const [roundIdx, setRoundIdx] = useState(0);
  const [touched, setTouched] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [guestOpen, setGuestOpen] = useState(false);
  const [acting, setActing] = useState(false);
  const [swapMode, setSwapMode] = useState(false);
  const [swapPick, setSwapPick] = useState<{ pid: number; name: string; matchId: number | null } | null>(null);

  const visibleRef = useRef(true);
  const versionRef = useRef('');
  const touchedRef = useRef(false);
  touchedRef.current = touched;

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [b, ps] = await Promise.all([
        api.getBoard(id),
        api.listParticipants(id).catch(() => [] as ParticipantVM[]),
      ]);
      setBoard(b);
      setRoster(ps);
      versionRef.current = b.version ?? '';
      setRoundIdx((prev) =>
        b.rounds.length === 0
          ? 0
          : touchedRef.current
            ? Math.max(0, Math.min(prev, b.rounds.length - 1))
            : Math.max(0, b.currentRound - 1),
      );
    } catch (e) {
      toastError(e);
    }
  }, [id]);

  useDidShow(() => {
    visibleRef.current = true;
    load();
  });

  useDidHide(() => {
    visibleRef.current = false;
  });

  useEffect(() => {
    return () => {
      visibleRef.current = false;
    };
  }, []);

  // 12s 轻量版本轮询：仅在页面可见、进行中且无弹层操作时查询 <200B 版本接口
  useEffect(() => {
    if (!id || board?.status !== ActivityStatus.ONGOING) return;
    const timer = setInterval(async () => {
      if (!visibleRef.current || acting || rosterOpen || guestOpen) return;
      try {
        const v = await api.getBoardVersion(id);
        if (v.version && v.version !== versionRef.current) {
          await load();
        }
      } catch {
        // 轮询网络波动静默忽略
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [id, board?.status, acting, rosterOpen, guestOpen, load]);

  const onRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };

  useShareAppMessage(() => ({
    title: board ? `对阵看板 · 第 ${board.currentRound}/${board.totalRounds} 轮，点我围观` : '对阵看板 · 点我围观',
    path: `/pages/board/index?id=${id}`,
  }));
  useShareTimeline(() => ({
    title: board ? `羽毛球对阵看板 · 第 ${board.currentRound}/${board.totalRounds} 轮` : '羽毛球对阵看板',
    query: `id=${id}`,
  }));

  const nameMap = useMemo(() => {
    const m = new Map<number, ParticipantVM>();
    board?.rounds.forEach((r) =>
      r.matches.forEach((mt) => {
        [...mt.teamA.participants, ...mt.teamB.participants].forEach((p) => m.set(p.id, p));
      }),
    );
    roster.forEach((p) => {
      if (!m.has(p.id)) m.set(p.id, p);
    });
    return m;
  }, [board, roster]);

  const myPid = useMemo(() => {
    if (!user) return null;
    const inRoster = roster.find((p) => p.userId === user.id);
    if (inRoster) return inRoster.id;
    if (!board) return null;
    for (const r of board.rounds) {
      for (const mt of r.matches) {
        const hit = [...mt.teamA.participants, ...mt.teamB.participants].find((p) => p.userId === user.id);
        if (hit) return hit.id;
      }
    }
    return null;
  }, [board, roster, user]);

  const myNext = useMemo<MyNextVM>(() => {
    if (!board || myPid == null) return null;
    let played = 0;
    let firstMatch: Extract<MyNextVM, { kind: 'match' }> | null = null;
    let firstByeIdx = -1;
    for (let i = 0; i < board.rounds.length; i += 1) {
      const r = board.rounds[i];
      const mine = r.matches.find((mt) =>
        [...mt.teamA.participants, ...mt.teamB.participants].some((p) => p.id === myPid),
      );
      if (mine && mine.status === MatchStatus.FINISHED) {
        played += 1;
        continue;
      }
      if (mine) {
        if (!firstMatch) {
          const inA = mine.teamA.participants.some((p) => p.id === myPid);
          const ours = inA ? mine.teamA.participants : mine.teamB.participants;
          const theirs = inA ? mine.teamB.participants : mine.teamA.participants;
          firstMatch = {
            kind: 'match',
            roundIdx: i,
            match: mine,
            partners: ours.filter((p) => p.id !== myPid),
            opponents: theirs,
            missing: missingOf(mine, ours.length, teamSizeOf(r)),
          };
        }
        continue;
      }
      const roundDone = r.matches.length > 0 && r.matches.every((mt) => mt.status === MatchStatus.FINISHED);
      if (firstByeIdx < 0 && !roundDone && r.byeParticipantIds.includes(myPid)) firstByeIdx = i;
    }
    if (firstByeIdx >= 0 && (!firstMatch || firstByeIdx < firstMatch.roundIdx)) {
      return {
        kind: 'bye',
        roundIdx: firstByeIdx,
        next: firstMatch ? { roundIdx: firstMatch.roundIdx, courtNo: firstMatch.match.courtNo } : null,
      };
    }
    return firstMatch ?? { kind: 'done', played };
  }, [board, myPid]);

  const isUpcomingRound = (r: RoundVM) =>
    r.matches.length === 0 || r.matches.some((mt) => mt.status !== MatchStatus.FINISHED);

  const hasPending = useMemo(() => !!board?.rounds.some(isUpcomingRound), [board]);

  const rosterRows = useMemo(() => {
    const active = new Set<number>();
    board?.rounds.forEach((r) => {
      const roundOpen = isUpcomingRound(r);
      r.matches.forEach((mt) => {
        if (mt.status === MatchStatus.FINISHED) return;
        [...mt.teamA.participants, ...mt.teamB.participants].forEach((p) => active.add(p.id));
      });
      if (roundOpen) r.byeParticipantIds.forEach((pid) => active.add(pid));
    });
    return roster.map((p) => ({ p, active: active.has(p.id) }));
  }, [board, roster]);

  if (!board) {
    return (
      <PageFrame title="对阵看板" activeTab="home">
        <View className="board">
          <View className="board__loading">
            <Text className="board__loading-txt">加载中…</Text>
          </View>
        </View>
      </PageFrame>
    );
  }

  const total = board.totalRounds || board.rounds.length;
  const round: RoundVM | undefined = board.rounds[roundIdx];
  const hasPrev = roundIdx > 0;
  const hasNext = roundIdx < board.rounds.length - 1;
  const cl = (courtNo: number) => courtLabel(board.courtLabels, courtNo);

  const isHost = !!user && board.hostId === user.id;
  const canEditRoster = isHost && board.status === ActivityStatus.ONGOING;
  const canScore =
    board.status === ActivityStatus.ONGOING && Boolean(isHost || myPid != null);
  const roundOpen = !!round && round.matches.some((m) => m.status !== MatchStatus.FINISHED);
  const roundTeamSize = round ? teamSizeOf(round) : 0;
  const swapping = canEditRoster && swapMode && roundOpen;
  const leftCount = rosterRows.filter((r) => !r.active).length;

  const finishedCount = board.rounds.reduce(
    (acc, r) => acc + r.matches.filter((m) => m.status === MatchStatus.FINISHED).length,
    0,
  );

  const byeList =
    round?.byeParticipantIds.map((pid) => ({ pid, name: nameMap.get(pid)?.displayName ?? '球友' })) ?? [];

  const openSlots = board.rounds.reduce((acc, r) => {
    const size = teamSizeOf(r);
    return (
      acc +
      r.matches.reduce(
        (s, m) =>
          s + missingOf(m, m.teamA.participants.length, size) + missingOf(m, m.teamB.participants.length, size),
        0,
      )
    );
  }, 0);

  const activeParticipantIds = rosterRows.filter((r) => r.active).map((r) => r.p.id);
  const isMe = (p: ParticipantVM) => myPid != null && p.id === myPid;
  const isMePid = (pid: number) => myPid != null && pid === myPid;

  const goPrev = () => {
    if (!hasPrev) return;
    setTouched(true);
    setSwapPick(null);
    setRoundIdx((i) => i - 1);
  };
  const goNext = () => {
    if (!hasNext) return;
    setTouched(true);
    setSwapPick(null);
    setRoundIdx((i) => i + 1);
  };
  const jumpRound = (i: number) => {
    setTouched(true);
    setSwapPick(null);
    setRoundIdx(i);
  };

  const applyBoard = async (vm: BoardVM) => {
    setBoard(vm);
    versionRef.current = vm.version ?? '';
    setRoundIdx((prev) => (vm.rounds.length === 0 ? 0 : Math.max(0, Math.min(prev, vm.rounds.length - 1))));
    setSwapPick(null);
    const ps = await api.listParticipants(id).catch(() => null);
    if (ps) setRoster(ps);
  };

  const onWithdraw = async (p: ParticipantVM) => {
    if (acting) return;
    const res = await Taro.showModal({
      title: `${p.displayName} 要走了？`,
      content:
        '会把 TA 从后面还没打的对局里换下来，由轮空的球友顶上；没人可顶就先在场上留个空位，等有人回来补，对局不会被撤掉。已经打完的比分不受影响。',
      confirmText: '确认换下',
      cancelText: '再想想',
    });
    if (!res.confirm) return;
    setActing(true);
    try {
      await applyBoard(await api.withdrawParticipant(id, p.id));
      Taro.showToast({ title: '已换下场', icon: 'none' });
    } catch (e) {
      toastError(e);
    } finally {
      setActing(false);
    }
  };

  const onRejoin = async (p: ParticipantVM) => {
    if (acting) return;
    setActing(true);
    try {
      await applyBoard(await api.rejoinParticipant(id, p.id));
      Taro.showToast({ title: '已回到轮空席', icon: 'none' });
    } catch (e) {
      toastError(e);
    } finally {
      setActing(false);
    }
  };

  const onAddMidGuest = async (data: { name: string; gender: Gender; level: SkillLevel }) => {
    setGuestOpen(false);
    if (acting) return;
    setActing(true);
    try {
      const added = await api.addGuest(id, {
        guestName: data.name,
        gender: data.gender,
        level: data.level,
      });
      await applyBoard(await api.rejoinParticipant(id, added.id));
      Taro.showToast({
        title: hasPending ? '已加入，可重排后续轮次' : '已加入名单',
        icon: 'none',
      });
    } catch (e) {
      toastError(e);
    } finally {
      setActing(false);
    }
  };

  const onReplanRemaining = async () => {
    if (acting || activeParticipantIds.length < 2) return;
    const res = await Taro.showModal({
      title: '重排后续轮次',
      content: '已开打和已结束的轮次原封不动，仅按当前在场名单重新安排后续未开始轮次（优先照顾新加入/少出场球友）。继续吗？',
      confirmText: '立即重排',
      confirmColor: '#16A34A',
    });
    if (!res.confirm) return;
    setActing(true);
    try {
      await applyBoard(
        await api.replanGrouping(id, {
          participantIds: activeParticipantIds,
          prioritizeLate: true,
        }),
      );
      setRosterOpen(false);
      Taro.showToast({ title: '已重排后续轮次', icon: 'success' });
    } catch (e) {
      toastError(e);
    } finally {
      setActing(false);
    }
  };

  const onAppendNextRound = async () => {
    if (acting || activeParticipantIds.length < 2) return;
    const res = await Taro.showModal({
      title: '再加 1 轮',
      content: '保留全部已有轮次历史，按当前实到阵容和实时积分（墨式）续排 1 轮？',
      confirmText: '加 1 轮',
      confirmColor: '#16A34A',
    });
    if (!res.confirm) return;
    setActing(true);
    try {
      const vm = await api.nextRoundGrouping(id, {
        participantIds: activeParticipantIds,
        addRounds: 1,
        prioritizeLate: true,
      });
      await applyBoard(vm);
      setRoundIdx(Math.max(0, vm.rounds.length - 1));
      setTouched(true);
      Taro.showToast({ title: '已追加第 ' + vm.rounds.length + ' 轮', icon: 'success' });
    } catch (e) {
      toastError(e);
    } finally {
      setActing(false);
    }
  };

  const onTapPlayer = async (pid: number, name: string, matchId: number | null) => {
    if (!swapping || acting) return;
    if (!swapPick) {
      setSwapPick({ pid, name, matchId });
      return;
    }
    if (swapPick.pid === pid) {
      setSwapPick(null);
      return;
    }
    const anchor = swapPick.matchId ?? matchId;
    if (anchor == null) {
      Taro.showToast({ title: '至少选一个场上的人', icon: 'none' });
      return;
    }
    setActing(true);
    try {
      await applyBoard(await api.swap(anchor, swapPick.pid, pid));
      Taro.showToast({ title: '本轮已换人', icon: 'none' });
    } catch (e) {
      toastError(e);
      setSwapPick(null);
    } finally {
      setActing(false);
    }
  };

  const enterScoring = (m: MatchVM) => {
    Taro.navigateTo({ url: `/pages/scoring/index?matchId=${m.id}&activityId=${id}` });
  };
  const goSummary = () => {
    Taro.navigateTo({ url: `/pages/summary/index?id=${id}` });
  };

  const renderSlots = (missing: number, align: 'left' | 'right') =>
    Array.from({ length: missing }, (_, i) => (
      <View key={`slot-${align}-${i}`} className="court__slot">
        {align === 'left' ? (
          <>
            <View className="court__slot-av">＋</View>
            <Text className="court__slot-name">空位</Text>
          </>
        ) : (
          <>
            <Text className="court__slot-name">空位</Text>
            <View className="court__slot-av">＋</View>
          </>
        )}
      </View>
    ));

  const renderTeam = (
    participants: ParticipantVM[],
    align: 'left' | 'right',
    matchId: number,
    missing: number,
  ) => (
    <View className={`court__team court__team--${align}`}>
      {participants.map((p) => (
        <View
          key={p.id}
          className={[
            'court__player',
            isMe(p) ? 'court__player--me' : '',
            swapping ? 'court__player--tap' : '',
            swapPick?.pid === p.id ? 'court__player--pick' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={swapping ? () => onTapPlayer(p.id, p.displayName, matchId) : undefined}
        >
          {align === 'left' ? (
            <>
              <Avatar name={p.displayName} src={p.avatarUrl} size={26} />
              <Text className="court__player-name">{p.displayName}</Text>
            </>
          ) : (
            <>
              <Text className="court__player-name">{p.displayName}</Text>
              <Avatar name={p.displayName} src={p.avatarUrl} size={26} />
            </>
          )}
        </View>
      ))}
      {renderSlots(missing, align)}
    </View>
  );

  const renderStack = (participants: ParticipantVM[]) => (
    <View className="result__stack">
      {participants.map((p, i) => {
        const me = isMe(p);
        return (
          <View
            key={p.id}
            className={`result__stack-item ${me ? 'result__stack-item--me' : ''}`}
            style={{ marginLeft: i === 0 ? 0 : px(-7), zIndex: me ? 10 : 9 - i }}
          >
            <Avatar name={p.displayName} src={p.avatarUrl} size={24} ring />
          </View>
        );
      })}
    </View>
  );

  const renderSchedNames = (participants: ParticipantVM[], missing: number) => (
    <>
      {participants.map((p, i) => (
        <Fragment key={p.id}>
          {i > 0 ? '/' : ''}
          <Text className={isMe(p) ? 'sched__name--me' : ''}>{p.displayName}</Text>
        </Fragment>
      ))}
      {Array.from({ length: missing }, (_, i) => (
        <Fragment key={`gap-${i}`}>
          {participants.length + i > 0 ? '/' : ''}
          <Text className="sched__gap">空位</Text>
        </Fragment>
      ))}
    </>
  );

  const switcherNode = (
    <View className="switcher">
      <View className={`switcher__arrow ${hasPrev ? '' : 'switcher__arrow--off'}`} onClick={goPrev}>
        ‹
      </View>
      <Text className="switcher__label">
        {total > 0 ? (
          <>
            第 {roundIdx + 1} 轮 <Text className="switcher__total">/ 共 {total} 轮</Text>
          </>
        ) : (
          '暂无轮次'
        )}
      </Text>
      <View className={`switcher__arrow switcher__arrow--next ${hasNext ? '' : 'switcher__arrow--off'}`} onClick={goNext}>
        ›
      </View>
    </View>
  );

  const mineNode = (() => {
    if (!myNext) return null;
    if (myNext.kind === 'done') {
      if (myNext.played <= 0) return null;
      return (
        <View className="mine">
          <View className="mine__deco" />
          <Text className="mine__label">我的今天</Text>
          <View className="mine__title">
            <Text className="mine__court">
              {board.status === ActivityStatus.FINISHED ? '本场已结束' : '今天你的场次全打完了'}
            </Text>
            <Text className="mine__meta num">共打 {myNext.played} 场 · 可去本场结算看排行</Text>
          </View>
        </View>
      );
    }
    if (myNext.kind === 'bye') {
      return (
        <View className="mine mine--bye" onClick={() => jumpRound(myNext.roundIdx)}>
          <View className="mine__deco" />
          <Text className="mine__label">我的下一场</Text>
          <View className="mine__title">
            <Text className="mine__court">第 {myNext.roundIdx + 1} 轮 · 轮空休息</Text>
            <Text className="mine__meta num">
              {myNext.next
                ? `再往后第 ${myNext.next.roundIdx + 1} 轮 · 场地 ${cl(myNext.next.courtNo)}`
                : '本轮休息，暂时没有下一场'}
            </Text>
          </View>
        </View>
      );
    }
    const { roundIdx: rIdx, match, partners, opponents, missing } = myNext;
    const isNow = rIdx === roundIdx;
    const courtNoText = cl(match.courtNo);
    const ongoing = match.status === MatchStatus.ONGOING;
    return (
      <View className="mine" onClick={!isNow ? () => jumpRound(rIdx) : undefined}>
        <View className="mine__deco" />
        <View className="mine__top">
          <Text className="mine__label">{isNow ? '我的这一场' : '我的下一场'}</Text>
          {ongoing ? (
            <View className="mine__badge">● 进行中</View>
          ) : !isNow ? (
            <View className="mine__jump">跳到第 {rIdx + 1} 轮 ›</View>
          ) : null}
        </View>
        <View className="mine__title">
          <Text className="mine__court num">场地 {courtNoText}</Text>
          <Text className="mine__meta num">第 {rIdx + 1} 轮</Text>
        </View>
        <View className="mine__lines">
          <View className="mine__line">
            <Text className="mine__line-k">{partners.length ? '搭档' : '形式'}</Text>
            <Text className="mine__line-v">
              {partners.length ? partners.map((p) => p.displayName).join('、') : missing > 0 ? '待补位' : '单打 1v1'}
            </Text>
          </View>
          <View className="mine__line">
            <Text className="mine__line-k">对手</Text>
            <Text className="mine__line-v">{opponents.map((p) => p.displayName).join('、')}</Text>
          </View>
        </View>
        {missing > 0 ? (
          <Text className="mine__hint">
            {canEditRoster ? '你这边还缺人，在「有人要走 / 有人来了」里让球友归队即可补上' : '你这边还缺人，等球友归队会自动补上'}
          </Text>
        ) : null}
        {canScore ? (
          <View
            className="mine__btn"
            onClick={(e) => {
              e.stopPropagation();
              enterScoring(match);
            }}
          >
            ▶ 进入计分
          </View>
        ) : null}
      </View>
    );
  })();

  const rosterNode = canEditRoster ? (
    <>
      {rosterOpen ? (
        <View className="rsheet">
          <View className="rsheet__mask" onClick={() => setRosterOpen(false)} />
          <View className="rsheet__panel">
            <View className="rsheet__handle" />
            <View className="rsheet__head">
              <View className="rsheet__head-txt">
                <Text className="rsheet__title">本场名单</Text>
                <Text className="rsheet__sub">
                  {!hasPending
                    ? '当前轮次均已打完，可追加新一轮或录入临时球友'
                    : openSlots > 0
                      ? `场上还空着 ${openSlots} 个位子，点「TA 回来了」或重排后续轮次即可补上`
                      : '换下的人由轮空球友顶替；增减人后也可一键重排后续未打轮次'}
                </Text>
              </View>
              <View className="rsheet__close" onClick={() => setRosterOpen(false)}>
                ✕
              </View>
            </View>

            <View className="rsheet__tools">
              <View className="rsheet__tool" onClick={() => setGuestOpen(true)}>
                ＋ 新增临时球友
              </View>
              {hasPending ? (
                <View className="rsheet__tool rsheet__tool--primary" onClick={onReplanRemaining}>
                  重排后续轮次
                </View>
              ) : null}
            </View>

            {rosterRows.length === 0 ? (
              <Empty text="没拉到本场名单" hint="关掉这里下拉刷新再试一次" />
            ) : (
              <ScrollView scrollY className="rsheet__list">
                {rosterRows.map(({ p, active }) => (
                  <View key={p.id} className="rsheet__row">
                    <Avatar name={p.displayName} src={p.avatarUrl} size={32} />
                    <View className="rsheet__info">
                      <View className="rsheet__nameline">
                        <Text className={`rsheet__name ${isMe(p) ? 'rsheet__name--me' : ''}`}>{p.displayName}</Text>
                        {p.isGuest ? <Tag text="临时" tone="muted" /> : null}
                      </View>
                      <Text className={`rsheet__state ${active ? '' : 'rsheet__state--off'}`}>
                        {!hasPending ? '赛程已打完' : active ? '在场上' : '已离场'}
                      </Text>
                    </View>
                    {hasPending ? (
                      <View
                        className={[
                          'rsheet__act',
                          active ? '' : 'rsheet__act--back',
                          acting ? 'rsheet__act--busy' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => (active ? onWithdraw(p) : onRejoin(p))}
                      >
                        {active ? 'TA 要走了' : 'TA 回来了'}
                      </View>
                    ) : null}
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      ) : null}
      <GuestSheet
        visible={guestOpen}
        mode="add"
        name=""
        gender={Gender.UNKNOWN}
        level={DEFAULT_LEVEL}
        onConfirm={onAddMidGuest}
        onClose={() => setGuestOpen(false)}
      />
    </>
  ) : null;

  return (
    <PageFrame
      title="对阵看板"
      activeTab="home"
      subHeader={switcherNode}
      refresherEnabled
      refresherTriggered={refreshing}
      onRefresh={onRefresh}
      overlay={rosterNode}
    >
      <View className="board">
        <View className="board__inner">
          {mineNode}

          {/* 名单变动入口（仅局长，进行中常驻，打完所有轮后也能加临时球友或加打下一轮） */}
          {canEditRoster ? (
            <View className="rbar" onClick={() => setRosterOpen(true)}>
              <Icon name="users" size={16} color="#0b5e34" />
              <View className="rbar__body">
                <Text className="rbar__title">有人要走 / 有人来了</Text>
                <Text className="rbar__sub">
                  {rosterRows.length === 0
                    ? '点此新增临时球友或拉取花名册'
                    : `本场 ${rosterRows.length} 人${leftCount > 0 ? ` · ${leftCount} 人已离场` : ''}${
                        openSlots > 0 ? ` · 场上缺 ${openSlots} 人` : ''
                      }`}
                </Text>
              </View>
              <Text className="rbar__arrow">›</Text>
            </View>
          ) : null}

          {canEditRoster ? (
            <View className="board__host-ops">
              {hasPending ? (
                <View className={`board__op ${acting ? 'board__op--busy' : ''}`} onClick={onReplanRemaining}>
                  重排后续轮次
                </View>
              ) : null}
              {board.rounds.length < 30 ? (
                <View
                  className={`board__op board__op--primary ${acting ? 'board__op--busy' : ''}`}
                  onClick={onAppendNextRound}
                >
                  ＋ 再加 1 轮
                </View>
              ) : null}
            </View>
          ) : null}

          {finishedCount > 0 ? (
            <View className="board__summary" onClick={goSummary}>
              <Text className="board__summary-txt">本场结算</Text>
              <Text className="board__summary-arrow">›</Text>
            </View>
          ) : null}

          {canEditRoster && roundOpen ? (
            <View className="swapbar">
              <View
                className={`swapbar__btn ${swapMode ? 'swapbar__btn--on' : ''}`}
                onClick={() => {
                  setSwapMode((v) => !v);
                  setSwapPick(null);
                }}
              >
                {swapMode ? '完成' : '本轮换人'}
              </View>
              <Text className="swapbar__hint">
                {swapMode
                  ? swapPick
                    ? `已选 ${swapPick.name}，再点另一人完成对调`
                    : '点一名球友，再点另一人（含轮空席）对调'
                  : '只调整本轮，不影响其它轮次'}
              </Text>
            </View>
          ) : null}

          {round && round.matches.length > 0 ? (
            round.matches.map((m) => {
              const done = m.status === MatchStatus.FINISHED;
              const ongoing = m.status === MatchStatus.ONGOING;
              const aWin = m.winner === Team.A;
              const bWin = m.winner === Team.B;
              const missA = missingOf(m, m.teamA.participants.length, roundTeamSize);
              const missB = missingOf(m, m.teamB.participants.length, roundTeamSize);
              const missTotal = missA + missB;
              return (
                <View key={m.id} className={`court ${done ? '' : 'court--active'}`}>
                  <View className="court__head">
                    <Text className="court__title">场地 {cl(m.courtNo)}</Text>
                    <View className="court__tags">
                      {missTotal > 0 ? <Tag text={`缺 ${missTotal} 人`} tone="warn" /> : null}
                      {done ? (
                        <Tag text="已结束" tone="muted" />
                      ) : ongoing ? (
                        <Tag text="● 进行中" tone="success" />
                      ) : (
                        <Tag text="待开始" tone="primary" />
                      )}
                    </View>
                  </View>

                  {done ? (
                    <View
                      className={`result ${canScore ? 'result--editable' : ''}`}
                      onClick={canScore ? () => enterScoring(m) : undefined}
                    >
                      {renderStack(m.teamA.participants)}
                      <View className="result__mid">
                        <Text className="result__score score">
                          <Text className={aWin ? 'result__num--win' : 'result__num--lose'}>{m.scoreA ?? 0}</Text>
                          <Text className="result__colon"> : </Text>
                          <Text className={bWin ? 'result__num--win' : 'result__num--lose'}>{m.scoreB ?? 0}</Text>
                        </Text>
                        {canScore ? <Text className="result__rejudge">点此改判</Text> : null}
                      </View>
                      {renderStack(m.teamB.participants)}
                    </View>
                  ) : (
                    <>
                      <View className="court__vs">
                        {renderTeam(m.teamA.participants, 'left', Number(m.id), missA)}
                        <Text className="court__vs-label">VS</Text>
                        {renderTeam(m.teamB.participants, 'right', Number(m.id), missB)}
                      </View>
                      {missTotal > 0 ? (
                        canEditRoster ? (
                          <View className="court__gap court__gap--act" onClick={() => setRosterOpen(true)}>
                            <Text className="court__gap-txt">
                              这场少 {missTotal} 人 · 让球友归队或把人换回来，位子会自动补上
                            </Text>
                            <Text className="court__gap-arrow">›</Text>
                          </View>
                        ) : (
                          <View className="court__gap">
                            <Text className="court__gap-txt">这场少 {missTotal} 人 · 位子留着，等球友归队补上</Text>
                          </View>
                        )
                      ) : null}
                      {canScore ? <PrimaryButton text="▶  进入计分" onClick={() => enterScoring(m)} /> : null}
                    </>
                  )}
                </View>
              );
            })
          ) : round && round.byeParticipantIds.length > 0 ? (
            <Empty text="本轮没排上对局" hint="场上人数不够开一场，等有人回来再打" />
          ) : (
            <Empty text="本轮暂无对局" hint="切换其它轮次看看" />
          )}

          {byeList.length > 0 ? (
            <View className="bye">
              <Text className="bye__tag">轮空</Text>
              <Text className="bye__txt">
                {byeList.map((b, i) => (
                  <Fragment key={b.pid}>
                    {i > 0 ? '、' : ''}
                    <Text className={isMePid(b.pid) ? 'bye__me' : ''}>{b.name}</Text>
                  </Fragment>
                ))}
                {' 本轮休息'}
              </Text>
            </View>
          ) : null}

          {swapping && byeList.length > 0 ? (
            <View className="bye__picks">
              {byeList.map((b) => (
                <View
                  key={b.pid}
                  className={`bye__pick ${swapPick?.pid === b.pid ? 'bye__pick--on' : ''}`}
                  onClick={() => onTapPlayer(b.pid, b.name, null)}
                >
                  <Text className="bye__pick-name">{b.name}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {board.rounds.length > 1 ? (
            <View className="sched">
              <View className="sched__head">
                <Text className="sched__title">完整赛程</Text>
                <Text className="sched__hint">点任意轮可切换查看</Text>
              </View>
              {board.rounds.map((r, i) => {
                const allDone = r.matches.length > 0 && r.matches.every((m) => m.status === MatchStatus.FINISHED);
                const anyLive = r.matches.some((m) => m.status === MatchStatus.ONGOING);
                const viewing = i === roundIdx;
                const byes = r.byeParticipantIds.map((pid) => ({ pid, name: nameMap.get(pid)?.displayName ?? '球友' }));
                const size = teamSizeOf(r);
                return (
                  <View
                    key={r.index}
                    className={`sched__round ${viewing ? 'sched__round--on' : ''}`}
                    onClick={() => jumpRound(i)}
                  >
                    <View className="sched__round-head">
                      <Text className="sched__round-name">第 {i + 1} 轮</Text>
                      {allDone ? <Tag text="已打完" tone="muted" /> : anyLive ? <Tag text="● 进行中" tone="success" /> : null}
                    </View>
                    {r.matches.map((m) => {
                      const done = m.status === MatchStatus.FINISHED;
                      return (
                        <View key={String(m.id)} className="sched__match">
                          <Text className="sched__court num">场{cl(m.courtNo)}</Text>
                          <Text className="sched__names">
                            {renderSchedNames(m.teamA.participants, missingOf(m, m.teamA.participants.length, size))}
                            <Text className="sched__vs"> vs </Text>
                            {renderSchedNames(m.teamB.participants, missingOf(m, m.teamB.participants.length, size))}
                          </Text>
                          {done ? (
                            <Text className="sched__score num">
                              <Text className={m.winner === Team.A ? 'sched__score--win' : ''}>{m.scoreA ?? 0}</Text>
                              <Text className="sched__score-colon">:</Text>
                              <Text className={m.winner === Team.B ? 'sched__score--win' : ''}>{m.scoreB ?? 0}</Text>
                            </Text>
                          ) : m.status === MatchStatus.ONGOING ? (
                            <Text className="sched__live">●</Text>
                          ) : null}
                        </View>
                      );
                    })}
                    {byes.length > 0 ? (
                      <Text className="sched__bye">
                        轮空 ·{' '}
                        {byes.map((b, bi) => (
                          <Fragment key={b.pid}>
                            {bi > 0 ? '、' : ''}
                            <Text className={isMePid(b.pid) ? 'sched__name--me' : ''}>{b.name}</Text>
                          </Fragment>
                        ))}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : null}

          <View className="board__pad" />
        </View>
      </View>
    </PageFrame>
  );
}
