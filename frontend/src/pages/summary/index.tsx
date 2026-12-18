import { useState, useCallback } from 'react';
import { View, Text } from '@tarojs/components';
import Taro, { useRouter, useDidShow, useShareAppMessage, useShareTimeline } from '@tarojs/taro';
import { ActivityStatus, GroupMode, type ActivityVM, type SummaryVM, type TodayRankRowVM } from '@badminton/shared';
import { api } from '../../services/endpoints';
import { useUser } from '../../store/user';
import { toastError } from '../../services/api';
import { Avatar, Empty, PrimaryButton, ShareCard, Icon, PageFrame } from '../../components';
import { fmtMonthDay, fmtWeekday } from '../../utils/format';
import './index.scss';

export default function Summary() {
  const router = useRouter();
  const id = Number(router.params.id);
  const me = useUser();
  const [data, setData] = useState<SummaryVM | null>(null);
  const [act, setAct] = useState<ActivityVM | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoadErr(false);
    try {
      const [s, a] = await Promise.all([api.getSummary(id), api.getActivity(id)]);
      setData(s);
      setAct(a);
    } catch (e) {
      setLoadErr(true);
      toastError(e);
    } finally {
      setLoaded(true);
    }
  }, [id]);

  useDidShow(() => {
    load();
  });

  // 平衡模式按胜场/净胜分；轮转模式按场均得分/场均净胜分
  const isBalanced = data?.mode === GroupMode.BALANCED;
  const modeLabel = isBalanced ? '智能平衡' : '个人积分制';

  const rankValue = (r: TodayRankRowVM) =>
    isBalanced ? `${r.wins}胜${r.losses}负` : `场均 ${r.avgPoints ?? r.points}`;
  const rankSub = (r: TodayRankRowVM) => {
    const diff = `${r.pointDiff >= 0 ? '+' : ''}${r.pointDiff}`;
    return isBalanced ? `净胜 ${diff}` : `${r.wins}胜${r.losses}负 · 净胜 ${diff}`;
  };

  const mvp = data?.mvp ?? null;
  const rank = data?.rank ?? [];
  const top3 = rank.slice(0, 3);
  const canHostFinish =
    !loadErr &&
    Boolean(act?.isHost) &&
    act?.status !== ActivityStatus.FINISHED &&
    act?.status !== ActivityStatus.CANCELLED;

  useShareAppMessage(() => ({
    title: act
      ? `${act.title} 今日战报${mvp ? ` · MVP ${mvp.displayName}` : ''}`
      : '今日战报',
    path: `/pages/summary/index?id=${id}`,
  }));
  useShareTimeline(() => ({
    title: act
      ? `${act.title} 今日战报${mvp ? ` · MVP ${mvp.displayName}` : ''}`
      : '今日战报',
    query: `id=${id}`,
  }));

  const goHome = () => Taro.switchTab({ url: '/pages/home/index' });

  const onFinish = async () => {
    if (!id || finishing) return;
    const res = await Taro.showModal({
      title: '结束活动',
      content: '结束后将无法继续计分，确定结束本场活动吗？',
      confirmText: '结束活动',
      confirmColor: '#16A34A',
    });
    if (!res.confirm) return;
    setFinishing(true);
    try {
      await api.finishActivity(id);
      Taro.showToast({ title: '已结束', icon: 'success', duration: 1000 });
      setTimeout(goHome, 1000);
    } catch (e) {
      toastError(e);
      setFinishing(false);
    }
  };

  const footerNode = loadErr ? (
    <PrimaryButton text="重新加载" onClick={load} />
  ) : !loaded ? null : (
    <>
      <View
        className="summary__share bm-btn bm-btn--solid bm-btn--block"
        onClick={() => setShareOpen(true)}
      >
        <Icon name="share" size={16} color="#ffffff" />
        <Text className="summary__share-txt">生成战报分享卡</Text>
      </View>
      <View className="summary__foot-gap" />
      {canHostFinish ? (
        <PrimaryButton text="结束活动" variant="outline" disabled={finishing} loading={finishing} onClick={onFinish} />
      ) : (
        <PrimaryButton text="返回主页" variant="outline" onClick={goHome} />
      )}
    </>
  );

  const overlayNode = (
    <ShareCard
      visible={shareOpen}
      onClose={() => setShareOpen(false)}
      forwardLabel="晒战报到群"
      tip="转发战报，约下一场"
    >
      <View className="sc-rep">
        <View className="sc-rep__hero">
          <Text className="sc-rep__brand">羽毛球小助手</Text>
          <Text className="sc-rep__title">{act?.title ?? '今日球局'}</Text>
          {act ? (
            <Text className="sc-rep__date num">
              {fmtMonthDay(act.startAt)} {fmtWeekday(act.startAt)} · {modeLabel}
            </Text>
          ) : null}
          {mvp ? (
            <View className="sc-rep__mvp">
              <Avatar name={mvp.displayName} src={mvp.avatarUrl ?? undefined} size={40} ring />
              <View className="sc-rep__mvp-info">
                <Text className="sc-rep__mvp-tag">本场 MVP</Text>
                <Text className="sc-rep__mvp-name">{mvp.displayName}</Text>
              </View>
              <Text className="sc-rep__mvp-score score">
                {mvp.wins}胜 · +{mvp.points}
              </Text>
            </View>
          ) : null}
        </View>
        <View className="sc-rep__list">
          <Text className="sc-rep__head">今日榜 TOP {top3.length}</Text>
          {top3.length === 0 ? (
            <Text className="sc-rep__head">本场暂无成绩</Text>
          ) : (
            top3.map((r) => (
              <View key={r.participantId} className="sc-rep__row">
                <Text className={`sc-rep__rank score ${r.rank === 1 ? 'sc-rep__rank--first' : ''}`}>{r.rank}</Text>
                <Text className="sc-rep__name">{r.displayName}</Text>
                <Text className="sc-rep__val score">{rankValue(r)}</Text>
              </View>
            ))
          )}
        </View>
      </View>
    </ShareCard>
  );

  return (
    <PageFrame title="本场结算" activeTab="home" footer={footerNode} overlay={overlayNode}>
      <View className="summary__inner">
        {loadErr ? (
          <Empty text="加载战报失败" hint="请检查网络后点击下方重新加载" />
        ) : !loaded ? (
          <Empty text="加载中…" />
        ) : (
          <>
            {mvp ? (
              <View className="mvp">
                <View className="mvp__deco" />
                <View className="mvp__avatar">
                  <Avatar name={mvp.displayName} src={mvp.avatarUrl ?? undefined} size={48} />
                </View>
                <View className="mvp__info">
                  <View className="mvp__tag">
                    <Icon name="trophy" size={13} color="#d7f26b" />
                    <Text className="mvp__tag-txt">本场 MVP</Text>
                  </View>
                  <Text className="mvp__name">{mvp.displayName}</Text>
                </View>
                <View className="mvp__score">
                  <Text className="mvp__wins score">{mvp.wins}胜</Text>
                  <Text className="mvp__pts">+{mvp.points} 分</Text>
                </View>
              </View>
            ) : null}

            <View className="summary__head">
              <Text className="summary__head-title">今日榜</Text>
              <Text className="summary__head-mode">{modeLabel}</Text>
            </View>

            {rank.length === 0 ? (
              <Empty text="本场还没有成绩" hint="完成计分后这里会生成今日榜" />
            ) : (
              <View className="rank">
                {rank.map((r, i) => {
                  const isMe = me != null && r.userId != null && r.userId === me.id;
                  return (
                    <View key={r.participantId}>
                      {i > 0 ? <View className="rank__sep" /> : null}
                      <View className={`rank__row ${r.rank > 3 && !isMe ? 'rank__row--dim' : ''} ${isMe ? 'rank__row--me' : ''}`}>
                        <Text className={`rank__badge ${r.rank === 1 ? 'rank__badge--first' : ''} score`}>{r.rank}</Text>
                        <View className="rank__avatar">
                          <Avatar name={r.displayName} src={r.avatarUrl ?? undefined} size={30} />
                        </View>
                        <View className="rank__main">
                          <View className="rank__nameline">
                            <Text className="rank__name">{r.displayName}</Text>
                            {isMe ? <Text className="rank__me-tag">我</Text> : null}
                          </View>
                          <Text className="rank__sub num">{rankSub(r)}</Text>
                        </View>
                        <Text className={`rank__val score ${r.rank === 1 ? 'rank__val--first' : ''}`}>{rankValue(r)}</Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </>
        )}
      </View>
    </PageFrame>
  );
}
