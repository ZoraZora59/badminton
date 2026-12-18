import { useState, useCallback, useRef, useEffect } from 'react';
import { View, Text, Input } from '@tarojs/components';
import Taro, { useRouter, useDidShow, useDidHide } from '@tarojs/taro';
import { MatchStatus, courtLabel, type MatchVM, type ParticipantVM } from '@badminton/shared';
import { api } from '../../services/endpoints';
import { ensureLogin } from '../../services/auth';
import { toastError } from '../../services/api';
import { clearScoreDraft, loadScoreDraft, saveScoreDraft } from '../../services/scoreDraft';
import { px } from '../../utils/px';
import { Avatar, PageFrame } from '../../components';
import './index.scss';

/** 一队头像组（双打两人叠放，单打一人）+ 队名 */
function teamLabel(ps: ParticipantVM[]): string {
  return ps.map((p) => p.displayName).join(' · ') || '—';
}

function setKeepAwake(on: boolean) {
  try {
    const res = Taro.setKeepScreenOn?.({ keepScreenOn: on }) as unknown;
    if (res && typeof (res as Promise<unknown>).catch === 'function') {
      (res as Promise<unknown>).catch(() => {});
    }
  } catch {
    // 忽略测试环境或不支持设备
  }
}

export default function Scoring() {
  const router = useRouter();
  const matchId = router.params.matchId ?? '';
  const activityId = Number(router.params.activityId);

  const [match, setMatch] = useState<MatchVM | null>(null);
  const [courtLabels, setCourtLabels] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [scoreA, setScoreA] = useState(0);
  const [scoreB, setScoreB] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const restoreToastShown = useRef(false);

  const load = useCallback(async () => {
    try {
      await ensureLogin();
      const board = await api.getBoard(activityId);
      setCourtLabels(board.courtLabels ?? null);
      let found: MatchVM | null = null;
      for (const r of board.rounds) {
        const m = r.matches.find((x) => String(x.id) === String(matchId));
        if (m) {
          found = m;
          break;
        }
      }
      setMatch(found);
      if (found) {
        const finished = found.status === MatchStatus.FINISHED;
        const draft = loadScoreDraft(found.id);
        if (!finished && draft) {
          setScoreA(draft.scoreA);
          setScoreB(draft.scoreB);
          if (!restoreToastShown.current && (draft.scoreA !== 0 || draft.scoreB !== 0)) {
            restoreToastShown.current = true;
            Taro.showToast({ title: '已恢复未提交的比分', icon: 'none' });
          }
        } else {
          if (finished && draft) {
            clearScoreDraft(found.id);
            Taro.showToast({ title: '该局比分已有人确认', icon: 'none' });
          }
          setScoreA(found.scoreA ?? 0);
          setScoreB(found.scoreB ?? 0);
        }
      }
    } catch (e) {
      toastError(e);
    } finally {
      setLoaded(true);
    }
  }, [activityId, matchId]);

  useDidShow(() => {
    setKeepAwake(true);
    load();
  });

  useDidHide(() => {
    setKeepAwake(false);
  });

  useEffect(() => () => setKeepAwake(false), []);

  // 比分一变就落本地草稿（已结束对局的改判不落，避免恢复时盖过最终比分）
  const applyScore = useCallback(
    (a: number, b: number) => {
      setScoreA(a);
      setScoreB(b);
      if (match && match.status !== MatchStatus.FINISHED) saveScoreDraft(match.id, a, b);
    },
    [match],
  );

  const onManualInput = (side: 'A' | 'B') => (e: { detail: { value: string } }) => {
    const raw = e.detail.value.replace(/[^\d]/g, '');
    const n = raw === '' ? 0 : Math.min(99, Number(raw));
    if (side === 'A') applyScore(n, scoreB);
    else applyScore(scoreA, n);
  };

  const tie = scoreA === scoreB;

  const submit = useCallback(
    async (kind: 'score' | 'rejudge') => {
      if (!match || submitting) return;
      if (tie) {
        Taro.showToast({ title: '比分不能相同，不能平局', icon: 'none' });
        return;
      }
      if (kind === 'rejudge') {
        const res = await Taro.showModal({
          title: '确认改判',
          content: `将本场比分修改为 ${scoreA} : ${scoreB}，会覆盖原有战绩记录，确定改判吗？`,
          cancelText: '再想想',
          confirmText: '确认改判',
          confirmColor: '#16A34A',
        });
        if (!res.confirm) return;
      }
      setSubmitting(true);
      try {
        if (kind === 'score') await api.score(match.id as number, scoreA, scoreB);
        else await api.rejudge(match.id as number, scoreA, scoreB);
        clearScoreDraft(match.id);
        Taro.showToast({ title: kind === 'score' ? '已确认胜负' : '已改判', icon: 'success' });
        setTimeout(() => Taro.navigateBack(), 600);
      } catch (e) {
        toastError(e);
        setSubmitting(false);
      }
    },
    [match, scoreA, scoreB, tie, submitting],
  );

  if (!loaded) {
    return (
      <PageFrame title="场地 · 计分">
        <View className="sc__state">
          <Text className="sc__loading">加载中…</Text>
        </View>
      </PageFrame>
    );
  }

  if (!match) {
    return (
      <PageFrame title="场地 · 计分">
        <View className="sc__state">
          <Text className="sc__loading">未找到该场对局</Text>
        </View>
      </PageFrame>
    );
  }

  const isFinished = match.status === MatchStatus.FINISHED;
  const aWin = scoreA > scoreB;
  const bWin = scoreB > scoreA;

  const renderAvatars = (ps: ParticipantVM[]) => (
    <View className="sc__avatars">
      {ps.map((p, i) => (
        <View key={p.id} className="sc__avatar-item" style={{ marginLeft: i === 0 ? 0 : px(-8), zIndex: 10 - i }}>
          <Avatar name={p.displayName} src={p.avatarUrl} size={28} ring />
        </View>
      ))}
    </View>
  );

  const footerNode = (
    <View className="sc__actions">
      <View
        className={`sc__btn sc__btn--primary ${submitting ? 'sc__btn--disabled' : ''}`}
        onClick={() => submit(isFinished ? 'rejudge' : 'score')}
      >
        <Text className="sc__check">✓</Text>
        {submitting ? '提交中…' : isFinished ? '确认改判' : '确认胜负'}
      </View>
    </View>
  );

  return (
    <PageFrame
      title={`场地 ${courtLabel(courtLabels, match.courtNo)} · ${isFinished ? '改判' : '计分'}`}
      footer={footerNode}
      footerBare
    >
      <View className="sc__inner">
        {/* 大字比分区 */}
        <View className="sc__score-card">
          <View className="sc__team">
            {renderAvatars(match.teamA.participants)}
            <Text className="sc__team-name">{teamLabel(match.teamA.participants)}</Text>
            <Text className={`sc__score score ${aWin ? 'sc__score--win' : ''}`}>{scoreA}</Text>
          </View>
          <View className="sc__colon">:</View>
          <View className="sc__team">
            {renderAvatars(match.teamB.participants)}
            <Text className="sc__team-name">{teamLabel(match.teamB.participants)}</Text>
            <Text className={`sc__score score ${bWin ? 'sc__score--win' : ''}`}>{scoreB}</Text>
          </View>
        </View>

        {/* 直接输入比分 + 21 分快捷预设（贴近场边先打完再录习惯） */}
        <View className="sc__manual">
          <Input
            className="sc__manual-input score"
            type="number"
            value={String(scoreA)}
            onInput={onManualInput('A')}
          />
          <Text className="sc__manual-colon">:</Text>
          <Input
            className="sc__manual-input score"
            type="number"
            value={String(scoreB)}
            onInput={onManualInput('B')}
          />
        </View>
        <View className="sc__presets">
          <View className="sc__preset" onClick={() => applyScore(21, scoreB)}>
            左队 21
          </View>
          <View className="sc__preset" onClick={() => applyScore(scoreA, 21)}>
            右队 21
          </View>
        </View>

        {/* 大按钮 +1 / -1 微调 */}
        <View className="sc__pads">
          <View className="sc__pad">
            <View className="sc__plus sc__plus--a" onClick={() => applyScore(Math.min(99, scoreA + 1), scoreB)}>
              +1
            </View>
            <View className="sc__minus" onClick={() => applyScore(Math.max(0, scoreA - 1), scoreB)}>
              −1
            </View>
          </View>
          <View className="sc__pad">
            <View className="sc__plus sc__plus--b" onClick={() => applyScore(scoreA, Math.min(99, scoreB + 1))}>
              +1
            </View>
            <View className="sc__minus" onClick={() => applyScore(scoreA, Math.max(0, scoreB - 1))}>
              −1
            </View>
          </View>
        </View>

        {tie ? <Text className="sc__hint">比分不能相同，需分出胜负</Text> : null}
      </View>
    </PageFrame>
  );
}
