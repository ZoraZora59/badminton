import { useState, useCallback } from 'react';
import { View, Text, ScrollView, Button } from '@tarojs/components';
import Taro, { useRouter, useDidShow, useShareAppMessage, useShareTimeline } from '@tarojs/taro';
import { displayUserRating, levelLabel, type PartnerSummaryVM, type UserStatsVM } from '@badminton/shared';
import { api } from '../../services/endpoints';
import { ensureLogin } from '../../services/auth';
import { toastError } from '../../services/api';
import { useNavMetrics } from '../../hooks/useNavMetrics';
import { Avatar, Empty, Icon, PrimaryButton } from '../../components';
import { fmtHM, fmtMonthDay } from '../../utils/format';
import { goBack } from '../../utils/nav';
import './index.scss';

function partnerRecord(p?: PartnerSummaryVM | null): string {
  if (!p || !p.games) return '';
  return `${p.wins ?? 0}胜${p.losses ?? 0}负`;
}

export default function Profile() {
  const router = useRouter();
  const queryId = Number(router.params.id);
  const isOther = Number.isFinite(queryId) && queryId > 0;
  const nav = useNavMetrics();

  const [stats, setStats] = useState<UserStatsVM | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showAllRecent, setShowAllRecent] = useState(false);
  const [selectedMatchId, setSelectedMatchId] = useState<number | null>(null);

  const explainRating = useCallback(() => {
    const games = stats?.user.ratedGames ?? 0;
    const baseTip = games > 0 ? `已统计 ${games} 局智能平衡有效对局` : '暂无智能平衡有效对局，当前为同级基准分';
    Taro.showModal({
      title: '天梯分',
      content: `${baseTip}。仅统计智能平衡完整完赛局（单双打共用），分组时仅在同级 L1–L6 内微调强弱，不跨级反转。`,
      showCancel: false,
      confirmText: '知道了',
    });
  }, [stats?.user.ratedGames]);
  const explainPartner = useCallback(() => {
    Taro.showModal({
      title: '最佳搭档',
      content: '和你同队并肩作战、一起赢球次数最多的队友。一起赢得越多，TA 越靠前。',
      showCancel: false,
      confirmText: '知道了',
    });
  }, []);
  const explainNemesis = useCallback(() => {
    Taro.showModal({
      title: '难兄难弟',
      content: '和你同队搭档、一起输球次数最多的人。可能只是配合还没磨合好，多打几场说不定就翻盘了。',
      showCancel: false,
      confirmText: '知道了',
    });
  }, []);

  const load = useCallback(async () => {
    try {
      const targetId = isOther ? queryId : (await ensureLogin()).id;
      const st = await api.getUserStats(targetId);
      setStats(st);
    } catch (e) {
      toastError(e);
    } finally {
      setLoaded(true);
    }
  }, [isOther, queryId]);

  useDidShow(() => {
    load();
  });

  useShareAppMessage(() => {
    const name = stats?.user.nickname ?? '我';
    const win = stats ? Math.round(stats.winRate * 100) : 0;
    return {
      title: `${name}的羽球战绩：${stats?.totalGames ?? 0} 局 · 胜率 ${win}%`,
      path: stats ? `/pages/player/index?id=${stats.user.id}` : '/pages/home/index',
    };
  });
  useShareTimeline(() => {
    const name = stats?.user.nickname ?? '我';
    const win = stats ? Math.round(stats.winRate * 100) : 0;
    return {
      title: `${name}的羽球战绩：${stats?.totalGames ?? 0} 局 · 胜率 ${win}%`,
      query: stats ? `id=${stats.user.id}` : '',
    };
  });

  const user = stats?.user;
  const selfLabel = isOther ? user?.nickname || 'TA' : '我';
  const totalGames = stats?.totalGames ?? 0;
  const wins = stats?.wins ?? 0;
  const losses = stats?.losses ?? 0;
  const winPct = stats ? Math.round(stats.winRate * 100) : 0;
  const points = stats?.points ?? 0;
  const avgPts = totalGames ? (points / totalGames).toFixed(1) : '0.0';

  const recentMatches = stats?.recentMatches ?? [];
  const trendItems = [...recentMatches].slice(0, 7).reverse();
  const recentWins = trendItems.filter((m) => m.result === 'WIN').length;
  const recentLosses = trendItems.length - recentWins;
  const maxScore = Math.max(21, ...trendItems.map((m) => Math.max(m.scoreFor, m.scoreAgainst)));
  const visibleMatches = showAllRecent ? recentMatches : recentMatches.slice(0, 3);

  const isNewbie = !!stats && stats.totalGames === 0;
  const bestRec = partnerRecord(stats?.bestPartner);
  const nemesisRec = partnerRecord(stats?.nemesis);

  const onSelectTrend = (matchId: number) => {
    setSelectedMatchId((prev) => (prev === matchId ? null : matchId));
    const idx = recentMatches.findIndex((m) => m.matchId === matchId);
    if (idx >= 3) {
      setShowAllRecent(true);
    }
  };

  return (
    <View className="profile">
      {/* 绿色 Hero */}
      <View className="profile__header">
        <View className="profile__glow" />
        <View className="profile__arc" />
        <View className="profile__statusbar" style={{ height: `${nav.statusBarHeight}px` }} />
        {isOther ? (
          <View className="profile__nav" style={{ height: `${nav.navBarHeight}px`, paddingRight: `${nav.capsuleReserve}px` }}>
            <View className="profile__back" onClick={goBack}>
              <Text className="profile__back-arrow">‹</Text>
            </View>
            <Text className="profile__nav-title">球友战绩</Text>
          </View>
        ) : null}
        <View
          className={`profile__hero ${isOther ? 'profile__hero--sub' : ''}`}
          style={!isOther ? { paddingRight: `${nav.capsuleReserve}px` } : undefined}
        >
          <Avatar name={user?.nickname} src={user?.avatarUrl} size={62} ring />
          <View className="profile__id">
            <Text className="profile__name">{user?.nickname ?? '—'}</Text>
            {user ? (
              <View className="profile__badges">
                <View className="profile__level">
                  <Text className="profile__level-txt">{levelLabel(user.defaultLevel)}</Text>
                </View>
                <View className="profile__rating" onClick={explainRating}>
                  <Text className="profile__rating-txt num">
                    天梯 {displayUserRating(user.defaultLevel, user.rating)}
                  </Text>
                </View>
              </View>
            ) : null}
          </View>
        </View>
      </View>

      {/* 内容区（外层 View 承担圆角裁切，避免 iOS ScrollView 圆角平切） */}
      <View className="profile__body">
        <ScrollView scrollY className="profile__scroll">
          <View className="profile__inner">
            {loaded && !stats ? (
              <Empty text="暂无战绩数据" hint="打几局，这里就会有你的高光时刻" />
            ) : isNewbie ? (
              <View className="profile__newbie">
                <Empty
                  text={isOther ? 'TA 还没有记录局' : '还没打过记录局'}
                  hint={isOther ? '打完计分后，战绩会沉淀在这里' : '报名一场球局，打完计分就有你的战绩'}
                />
                {!isOther ? (
                  <View className="profile__newbie-cta">
                    <PrimaryButton text="去报名球局" onClick={() => Taro.switchTab({ url: '/pages/home/index' })} />
                    <View className="profile__newbie-gap" />
                    <PrimaryButton text="发起球局" variant="outline" onClick={() => Taro.navigateTo({ url: '/pages/create/index' })} />
                  </View>
                ) : null}
              </View>
            ) : (
              <>
                {/* 核心战绩一体卡 */}
                <View className="profile__summary">
                  <View className="profile__stat">
                    <Text className="profile__stat-num num">{totalGames}</Text>
                    <Text className="profile__stat-label">参赛局</Text>
                    <Text className="profile__stat-sub num">{wins}胜 {losses}负</Text>
                  </View>
                  <View className="profile__stat-sep" />
                  <View className="profile__stat">
                    <Text className={`profile__stat-num num ${winPct >= 50 ? 'profile__stat-num--green' : ''}`}>
                      {winPct}%
                    </Text>
                    <Text className="profile__stat-label">胜率</Text>
                    <View className="profile__rate-track">
                      <View className="profile__rate-fill" style={{ width: `${Math.max(6, winPct)}%` }} />
                    </View>
                  </View>
                  <View className="profile__stat-sep" />
                  <View className="profile__stat">
                    <Text className="profile__stat-num num">{points}</Text>
                    <Text className="profile__stat-label">总得分</Text>
                    <Text className="profile__stat-sub num">均 {avgPts}</Text>
                  </View>
                </View>

                {/* 最佳搭档 / 难兄难弟 */}
                <View className="profile__row">
                  <View className="profile__mini" onClick={explainPartner}>
                    <View className="profile__mini-av profile__mini-av--partner">
                      <Avatar name={stats?.bestPartner?.displayName} src={stats?.bestPartner?.avatarUrl} size={40} />
                    </View>
                    <View className="profile__mini-info">
                      <View className="profile__mini-head">
                        <Text className="profile__mini-label">最佳搭档</Text>
                        <View className="profile__mini-q">
                          <Text className="profile__mini-q-txt">?</Text>
                        </View>
                      </View>
                      <Text className="profile__mini-name">{stats?.bestPartner?.displayName ?? '暂无'}</Text>
                      {bestRec ? (
                        <View className="profile__mini-badge profile__mini-badge--win">
                          <Text className="profile__mini-badge-txt num">{bestRec}</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                  <View className="profile__mini" onClick={explainNemesis}>
                    <View className="profile__mini-av profile__mini-av--nemesis">
                      <Avatar name={stats?.nemesis?.displayName} src={stats?.nemesis?.avatarUrl} size={40} />
                    </View>
                    <View className="profile__mini-info">
                      <View className="profile__mini-head">
                        <Text className="profile__mini-label">难兄难弟</Text>
                        <View className="profile__mini-q">
                          <Text className="profile__mini-q-txt">?</Text>
                        </View>
                      </View>
                      <Text className="profile__mini-name">{stats?.nemesis?.displayName ?? '暂无'}</Text>
                      {nemesisRec ? (
                        <View className="profile__mini-badge profile__mini-badge--loss">
                          <Text className="profile__mini-badge-txt num">{nemesisRec}</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                </View>

                {/* 近 N 局得分趋势 */}
                {trendItems.length ? (
                  <View className="profile__trend">
                    <View className="profile__card-head">
                      <Text className="profile__card-title">近 {trendItems.length} 局得分</Text>
                      <Text className="profile__trend-sum num">{recentWins}胜 {recentLosses}负</Text>
                    </View>
                    <View className="profile__bars">
                      {trendItems.map((m, i) => {
                        const pct = Math.max(14, Math.min(100, Math.round((m.scoreFor / maxScore) * 100)));
                        const isWin = m.result === 'WIN';
                        const isLatest = i === trendItems.length - 1;
                        const active = selectedMatchId != null ? selectedMatchId === m.matchId : isLatest;
                        return (
                          <View
                            key={m.matchId}
                            className="profile__bar-col"
                            onClick={() => onSelectTrend(m.matchId)}
                          >
                            <Text className={`profile__bar-val num ${active ? 'profile__bar-val--on' : ''}`}>
                              {m.scoreFor}
                            </Text>
                            <View className="profile__bar-track">
                              <View
                                className={`profile__bar-fill ${isWin ? 'profile__bar-fill--win' : 'profile__bar-fill--loss'} ${active ? 'profile__bar-fill--on' : ''}`}
                                style={{ height: `${pct}%` }}
                              />
                            </View>
                            <Text className={`profile__bar-res ${isWin ? 'profile__bar-res--win' : 'profile__bar-res--loss'}`}>
                              {isWin ? '胜' : '负'}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                {/* 近期对局分组卡片（默认展示前 3 局，支持展开全部） */}
                {recentMatches.length ? (
                  <View className="profile__recent">
                    <View className="profile__card-head">
                      <Text className="profile__card-title">近期对局</Text>
                      {recentMatches.length > 3 ? (
                        <Text
                          className="profile__card-act"
                          onClick={() => setShowAllRecent((s) => !s)}
                        >
                          {showAllRecent ? '收起 ▲' : `展开全部 (${recentMatches.length}) ▼`}
                        </Text>
                      ) : null}
                    </View>
                    <View className="profile__matches">
                      {visibleMatches.map((m) => {
                        const win = m.result === 'WIN';
                        const highlighted = selectedMatchId === m.matchId;
                        return (
                          <View
                            key={m.matchId}
                            className={`profile__match ${highlighted ? 'profile__match--active' : ''}`}
                          >
                            <View className={`profile__match-tag ${win ? 'profile__match-tag--win' : 'profile__match-tag--loss'}`}>
                              <Text className="profile__match-tag-txt">{win ? '胜' : '负'}</Text>
                            </View>
                            <View className="profile__match-body">
                              <View className="profile__match-line">
                                <Text className="profile__match-vs">
                                  {m.partners.length ? `${selfLabel} / ${m.partners.join('、')}` : selfLabel}
                                </Text>
                                <Text className={`profile__match-score num ${win ? 'profile__match-score--win' : ''}`}>
                                  {m.scoreFor} : {m.scoreAgainst}
                                </Text>
                              </View>
                              <View className="profile__match-line profile__match-line--sub">
                                <Text className="profile__match-opp">vs {m.opponents.join('、') || '对手'}</Text>
                                <Text className="profile__match-date num">
                                  {fmtMonthDay(m.playedAt)} {fmtHM(m.playedAt)}
                                </Text>
                              </View>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                {/* 分享按钮随内容流展示（避免底部孤立双层白底栏） */}
                {!isOther && stats ? (
                  <View className="profile__share-wrap">
                    <Button className="profile__share" openType="share">
                      <Icon name="share" size={16} color="#0b6e35" />
                      <Text className="profile__share-txt">分享我的战绩</Text>
                    </Button>
                  </View>
                ) : null}
              </>
            )}
            <View className={`profile__pad ${!isOther ? 'profile__pad--tab' : ''}`} />
          </View>
        </ScrollView>
      </View>
    </View>
  );
}
