import { useState, useCallback, useMemo, useRef } from 'react';
import { View, Text } from '@tarojs/components';
import Taro, { useRouter, useDidShow } from '@tarojs/taro';
import {
  SignupStatus,
  SkillLevel,
  Gender,
  DEFAULT_LEVEL,
  levelLabel,
  type ActivityVM,
  type SignupVM,
  type ParticipantVM,
} from '@badminton/shared';
import { api } from '../../services/endpoints';
import { ensureLogin } from '../../services/auth';
import { toastError } from '../../services/api';
import { Avatar, Tag, Empty, LevelSheet, GuestSheet, PageFrame } from '../../components';
import './index.scss';

/** 性别简记：混双配队要用，行内用小标显示 */
const genderMark = (g: Gender): string => (g === Gender.MALE ? '♂ 男' : g === Gender.FEMALE ? '♀ 女' : '');

/** 本地签到草稿：以 signupId 为键，记录是否实到 + 本场水平（覆盖默认） */
interface Draft {
  checkedIn: boolean;
  level: SkillLevel;
}

export default function Checkin() {
  const router = useRouter();
  const id = Number(router.params.id);

  const [activity, setActivity] = useState<ActivityVM | null>(null);
  const [signups, setSignups] = useState<SignupVM[]>([]);
  const [guests, setGuests] = useState<ParticipantVM[]>([]);
  const [draft, setDraft] = useState<Record<number, Draft>>({});
  const [submitting, setSubmitting] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const dirtyRef = useRef(false);
  // 本次会话里局长手动改过本场水平的 signupId：服务端 perGameLevel 仍为空，但不该再当作「默认值」提示
  const [levelTouched, setLevelTouched] = useState<Record<number, boolean>>({});

  // 选水平弹层：正在编辑的 signupId（null = 关闭）
  const [sheetFor, setSheetFor] = useState<number | null>(null);
  // 临时球友录入弹层：add = 新增；edit = 编辑某个已有 Guest（含 +1 带人占位）
  const [guestEditor, setGuestEditor] = useState<{ mode: 'add' } | { mode: 'edit'; guest: ParticipantVM } | null>(
    null,
  );

  const load = useCallback(async () => {
    try {
      await ensureLogin();
      const [act, checkin] = await Promise.all([api.getActivity(id), api.getCheckin(id)]);
      setActivity(act);
      setSignups(checkin.signups);
      setGuests(checkin.guests);
      // 仅首次加载或用户尚未修改本地勾选/水平时同步服务端草稿，避免切后台或选完头像/弹层回来覆写编辑
      if (!dirtyRef.current) {
        const next: Record<number, Draft> = {};
        checkin.signups.forEach((s) => {
          next[s.id] = { checkedIn: s.checkedIn, level: s.perGameLevel ?? s.user.defaultLevel ?? DEFAULT_LEVEL };
        });
        setDraft(next);
      } else {
        setDraft((prev) => {
          const next = { ...prev };
          checkin.signups.forEach((s) => {
            if (!next[s.id]) {
              next[s.id] = { checkedIn: s.checkedIn, level: s.perGameLevel ?? s.user.defaultLevel ?? DEFAULT_LEVEL };
            }
          });
          return next;
        });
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

  // 正选名单（报名 + 不含请假/候补）= 可签到对象
  const roster = useMemo(() => signups.filter((s) => s.status === SignupStatus.SIGNED_UP), [signups]);
  const candidates = useMemo(() => signups.filter((s) => s.status === SignupStatus.WAITLIST), [signups]);

  const checkedCount = roster.filter((s) => draft[s.id]?.checkedIn).length;
  const allChecked = roster.length > 0 && checkedCount === roster.length;
  // 实到人数 = 勾选的正选 + 已加临时球友（Guest 默认到场）
  const goCount = checkedCount + guests.length;
  /**
   * 「本场水平还没确认过」的判定只认服务端的 perGameLevel：为空说明局长从没为这人定过本场水平，
   * 行上显示的是报名人默认值（从群链接直接报名的人常年停在默认档，会把智能平衡拉成随机分组）。
   * 本地 draft 里存的是回落后的值，不能用来判断，只有本次在弹层里改过才算确认。
   */
  const isDefaultLevel = (s: SignupVM) => s.perGameLevel == null && !levelTouched[s.id];
  const defaultLevelCount = roster.filter(isDefaultLevel).length;

  const toggle = (signupId: number) => {
    dirtyRef.current = true;
    setDraft((d) => {
      const cur = d[signupId];
      if (!cur) return d;
      return { ...d, [signupId]: { ...cur, checkedIn: !cur.checkedIn } };
    });
  };

  const toggleAll = () => {
    dirtyRef.current = true;
    const target = !allChecked;
    setDraft((d) => {
      const next = { ...d };
      roster.forEach((s) => {
        if (next[s.id]) next[s.id] = { ...next[s.id], checkedIn: target };
      });
      return next;
    });
  };

  const setLevel = (level: SkillLevel) => {
    if (sheetFor == null) return;
    const cur = draft[sheetFor];
    if (!cur) {
      setSheetFor(null);
      return;
    }
    dirtyRef.current = true;
    setDraft((d) => ({ ...d, [sheetFor]: { ...cur, level } }));
    setLevelTouched((t) => ({ ...t, [sheetFor]: true }));
    setSheetFor(null);
  };

  // GuestSheet 提交：add → 新建临时球友；edit → 改昵称/性别/本场水平（含 +1 带人占位）
  const submitGuest = async (data: { name: string; gender: Gender; level: SkillLevel }) => {
    const editor = guestEditor;
    setGuestEditor(null);
    if (!editor) return;
    try {
      if (editor.mode === 'add') {
        const guest = await api.addGuest(id, { guestName: data.name, gender: data.gender, level: data.level });
        setGuests((g) => [...g, guest]);
        Taro.showToast({ title: '已添加', icon: 'success' });
      } else {
        const updated = await api.updateGuest(id, editor.guest.id, {
          displayName: data.name,
          gender: data.gender,
          level: data.level,
        });
        setGuests((list) => list.map((x) => (x.id === editor.guest.id ? updated : x)));
      }
    } catch (e) {
      toastError(e);
    }
  };

  // 移除临时球友；+1 占位移除会让带人者 plusOne 减 1（本地同步，避免重拉重置签到草稿）
  const removeGuestRow = async (g: ParticipantVM) => {
    try {
      const res = await Taro.showModal({
        title: '移除球友',
        content: `确定移除「${g.displayName}」？`,
        confirmText: '移除',
        cancelText: '取消',
      });
      if (!res.confirm) return;
      await api.removeGuest(id, g.id);
      setGuests((list) => list.filter((x) => x.id !== g.id));
      if (g.broughtBySignupId != null) {
        setSignups((list) =>
          list.map((s) => (s.id === g.broughtBySignupId ? { ...s, plusOne: Math.max(0, s.plusOne - 1) } : s)),
        );
      }
    } catch (e) {
      toastError(e);
    }
  };

  const promote = async (signupId: number) => {
    try {
      const updated = await api.promote(id, signupId);
      setSignups(updated);
      dirtyRef.current = true;
      // 新晋正选强制勾选实到（覆盖草稿中原先可能是 checkedIn: false 的候补占位）
      setDraft((d) => {
        const next = { ...d };
        updated.forEach((s) => {
          const prev = next[s.id];
          const lv = prev?.level ?? s.perGameLevel ?? s.user.defaultLevel ?? DEFAULT_LEVEL;
          if (s.id === signupId) {
            next[s.id] = { level: lv, checkedIn: true };
          } else if (!prev) {
            next[s.id] = { level: lv, checkedIn: s.checkedIn };
          }
        });
        return next;
      });
      Taro.showToast({ title: '已补位并勾选实到', icon: 'success' });
    } catch (e) {
      toastError(e);
    }
  };

  const confirm = async () => {
    if (submitting) return;
    // 0 人进分组只会看到一页空名单，这里挡住并说明原因（底部按钮的置灰态此前只是样式）
    if (goCount === 0) {
      Taro.showToast({ title: '还没有人签到，先勾选实到球友', icon: 'none' });
      return;
    }
    setSubmitting(true);
    try {
      await api.batchCheckin(id, {
        items: signups.map((s) => {
          /**
           * 只回传「确认过」的本场水平：本次在弹层里改过，或服务端本来就有值。
           * 没确认过的不传（后端该字段可选，不传即保留原值 null），分组时照样回落到
           * 报名人默认水平，结果不变；但「这人的水平还是系统默认」的信号能留到下次进签到页。
           */
          const confirmed = levelTouched[s.id] ? draft[s.id]?.level : s.perGameLevel ?? undefined;
          return {
            signupId: s.id,
            checkedIn: draft[s.id]?.checkedIn ?? s.checkedIn,
            ...(confirmed ? { perGameLevel: confirmed } : {}),
          };
        }),
      });
      dirtyRef.current = false;
      Taro.navigateTo({ url: `/pages/grouping/index?id=${id}` });
    } catch (e) {
      toastError(e);
    } finally {
      setSubmitting(false);
    }
  };

  const renderSignup = (s: SignupVM) => {
    const isLeave = s.status === SignupStatus.LEAVE;
    const checked = !!draft[s.id]?.checkedIn;
    const level = draft[s.id]?.level ?? s.perGameLevel ?? s.user.defaultLevel ?? DEFAULT_LEVEL;
    const isHost = activity != null && s.user.id === activity.hostId;
    const guessed = isDefaultLevel(s);
    const ratedSub =
      (s.user.ratedGames ?? 0) > 0 && s.user.rating != null ? `天梯 ${s.user.rating}` : '';
    const subText = [isHost ? '局长' : '', ratedSub].filter(Boolean).join(' · ');

    return (
      <View key={s.id} className={`ck-row ${isLeave ? 'ck-row--off' : ''}`}>
        <View className="ck-row__tap" onClick={() => !isLeave && toggle(s.id)}>
          {isLeave ? (
            <View className="ck-row__box" />
          ) : (
            <View className={`ck-row__box ${checked ? 'ck-row__box--on' : ''}`}>
              {checked ? (
                <Text className="ck-row__tick">✓</Text>
              ) : null}
            </View>
          )}
          <Avatar name={s.user.nickname} src={s.user.avatarUrl} size={34} />
          <View className="ck-row__info">
            <View className="ck-row__nameline">
              <Text className="ck-row__name">{s.user.nickname}</Text>
              {s.plusOne > 0 ? <Tag text={`带${s.plusOne}人`} tone="accent" /> : null}
            </View>
            {subText ? <Text className="ck-row__sub num">{subText}</Text> : null}
          </View>
        </View>
        {isLeave ? (
          <Tag text="请假" tone="warn" />
        ) : (
          <View
            className={`ck-row__lv ${guessed ? 'ck-row__lv--guess' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              setSheetFor(s.id);
            }}
          >
            {levelLabel(level)}
            {guessed ? <Text className="ck-row__lv-def">默认</Text> : null}
            <Text className="ck-row__caret">▾</Text>
          </View>
        )}
      </View>
    );
  };

  const renderGuest = (g: ParticipantVM, bringerName?: string) => {
    const openEdit = () => setGuestEditor({ mode: 'edit', guest: g });
    const gm = genderMark(g.gender);
    return (
      <View key={`g-${g.id}`} className="ck-row">
        <View className="ck-row__box ck-row__box--on">
          <Text className="ck-row__tick">✓</Text>
        </View>
        <Avatar name={g.displayName} src={g.avatarUrl} size={34} />
        <View className="ck-row__info" onClick={openEdit}>
          <View className="ck-row__nameline">
            <Text className="ck-row__name">{g.displayName}</Text>
            <Tag text={bringerName ? '带' : '临时'} tone="accent" />
            {gm ? <Text className="ck-row__gender">{gm}</Text> : null}
            <Text className="ck-row__edit">✎</Text>
          </View>
          <Text className="ck-row__sub">
            {bringerName ? `${bringerName} 带 · 点击编辑` : '点击编辑昵称 / 性别 / 水平'}
          </Text>
        </View>
        <View className="ck-row__lv" onClick={openEdit}>
          {levelLabel(g.level)}
          <Text className="ck-row__caret">▾</Text>
        </View>
        <View className="ck-row__del" onClick={() => removeGuestRow(g)}>
          ✕
        </View>
      </View>
    );
  };

  const sheetSignup = sheetFor != null ? signups.find((s) => s.id === sheetFor) : undefined;
  const empty = signups.length === 0 && guests.length === 0;

  const footerNode = (
    <View
      className={`ck__go ${submitting || goCount === 0 ? 'ck__go--disabled' : ''}`}
      onClick={confirm}
    >
      确认参赛 {goCount} 人 · 去分组 →
    </View>
  );
  const overlayNode = (
    <>
      <LevelSheetLazy
        visible={sheetFor != null}
        value={sheetSignup ? draft[sheetSignup.id]?.level ?? DEFAULT_LEVEL : DEFAULT_LEVEL}
        signup={sheetSignup}
        onConfirm={setLevel}
        onClose={() => setSheetFor(null)}
      />
      <GuestSheet
        visible={guestEditor != null}
        mode={guestEditor?.mode ?? 'add'}
        name={guestEditor?.mode === 'edit' ? guestEditor.guest.displayName : ''}
        gender={guestEditor?.mode === 'edit' ? guestEditor.guest.gender : Gender.UNKNOWN}
        level={guestEditor?.mode === 'edit' ? guestEditor.guest.level : DEFAULT_LEVEL}
        onConfirm={submitGuest}
        onClose={() => setGuestEditor(null)}
      />
    </>
  );

  if (!loaded) {
    return (
      <PageFrame title="签到 · 确定参赛">
        <View className="ck__loading">
          <Empty text="加载中…" />
        </View>
      </PageFrame>
    );
  }

  return (
    <PageFrame
      title="签到 · 确定参赛"
      footer={footerNode}
      overlay={overlayNode}
    >
      <View className="ck__inner">
        <View className="ck__head">
          <Text className="ck__count">
            已到 <Text className="ck__count-n num">{goCount}</Text> / {roster.length + guests.length}
          </Text>
          {roster.length > 0 ? (
            <Text className="ck__all" onClick={toggleAll}>
              {allChecked ? '取消全选' : '全选'}
            </Text>
          ) : null}
        </View>

        {!empty && defaultLevelCount > 0 ? (
          <Text className="ck__tip">
            <Text className="ck__tip-n num">{defaultLevelCount}</Text> 人还是默认水平，点一下改成本场水平，分组更均衡
          </Text>
        ) : null}

        {empty ? (
          <Empty text="还没有报名的球友" hint="先回活动详情邀请好友报名" />
        ) : (
          <>
            {roster.flatMap((s) => [
              renderSignup(s),
              ...guests
                .filter((g) => g.broughtBySignupId === s.id)
                .map((g) => renderGuest(g, s.user.nickname)),
            ])}
            {guests.filter((g) => g.broughtBySignupId == null).map((g) => renderGuest(g))}
            {signups.filter((s) => s.status === SignupStatus.LEAVE).map(renderSignup)}

            <View className="ck-add" onClick={() => setGuestEditor({ mode: 'add' })}>
              <Text className="ck-add__plus">＋</Text>
              添加临时球友（无微信占位）
            </View>

            {candidates.length > 0 ? (
              <View className="ck-wait">
                <Text className="ck-wait__text">候补 {candidates.length} 人 · 可补位</Text>
                <Text className="ck-wait__btn" onClick={() => promote(candidates[0].id)}>
                  补位 ›
                </Text>
              </View>
            ) : null}
          </>
        )}
        <View className="ck__pad" />
        </View>
    </PageFrame>
  );
}

/** 包一层以注入「为某人设本场水平」的标题 */
function LevelSheetLazy(props: {
  visible: boolean;
  value: SkillLevel;
  signup?: SignupVM;
  onConfirm: (l: SkillLevel) => void;
  onClose: () => void;
}) {
  const { visible, value, signup, onConfirm, onClose } = props;
  const title = signup ? `${signup.user.nickname} · 本场水平` : '本场水平';
  return <LevelSheet visible={visible} value={value} title={title} onConfirm={onConfirm} onClose={onClose} />;
}
