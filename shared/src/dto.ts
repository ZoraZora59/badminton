import {
  ActivityStatus,
  Gender,
  GroupMode,
  MatchStatus,
  PlayType,
  RotationKind,
  SignupStatus,
  SkillLevel,
  Team,
} from './enums';

// ============ 统一响应包 ============
export interface ApiResponse<T = unknown> {
  /** 0 = 成功，非 0 = 业务/系统错误 */
  code: number;
  message: string;
  data: T;
}

// ============ 用户 / 鉴权 ============
export interface UserVM {
  id: number;
  nickname: string;
  avatarUrl: string;
  gender: Gender;
  defaultLevel: SkillLevel;
  /** 当前天梯分（null = 暂无已计入的智能平衡完赛局） */
  rating?: number | null;
  /** 已计入天梯分的有效对局数 */
  ratedGames?: number;
  createdAt: string; // ISO，UTC
}

/** POST /auth/login */
export interface LoginReq {
  /** 真实微信：wx.login 拿到的 code */
  code?: string;
  /** 本地 mock：可选指定 openid（不传则随机） */
  mockOpenid?: string;
}
export interface LoginResp {
  token: string;
  user: UserVM;
  /** 是否新建用户（首次登录） */
  isNew: boolean;
}

/** PATCH /users/me —— 打通微信头像/昵称，写入“我们自己的 User” */
export interface UpdateProfileReq {
  nickname?: string;
  avatarUrl?: string;
  gender?: Gender;
  defaultLevel?: SkillLevel;
}

// ============ 活动 ============
export interface ActivityMemberVM {
  id: number;
  nickname: string;
  avatarUrl: string;
}
export interface ActivityVM {
  id: number;
  hostId: number;
  hostNickname: string;
  title: string;
  startAt: string;
  endAt: string | null;
  venue: string;
  courtCount: number;
  /** 球馆真实场地编号，逗号分隔如 "5,6,12"；null/不足时展示回落成序号 */
  courtLabels: string | null;
  capacity: number;
  signupDeadline: string | null;
  playType: PlayType;
  defaultMode: GroupMode;
  /** 混双约束：每队尽量一男一女（仅双打有意义，分组时强制约束）。建局阶段设置 */
  mixedDoubles: boolean;
  remark: string | null;
  status: ActivityStatus;
  createdAt: string;
  /**
   * 活动行最近一次变更时间（建局/开打/结束/取消/编辑都会刷新），首页列表按它倒序排。
   * 注意：报名/签到/计分只改 Signup/Match 行，不会刷新这里。
   */
  updatedAt: string;
  // 聚合
  signedUpCount: number;
  waitlistCount: number;
  leaveCount: number;
  /** 报名头像墙预览（前若干位正选用户） */
  members: ActivityMemberVM[];
  /** 当前用户视角 */
  isHost?: boolean;
  mySignupStatus?: SignupStatus | null;
  /** 当前用户是否已签到（仅自己已报名时有意义） */
  myCheckedIn?: boolean;
}

export interface CreateActivityReq {
  title: string;
  startAt: string;
  endAt?: string | null;
  venue: string;
  courtCount: number;
  /** 球馆真实场地编号，逗号分隔如 "5,6,12"；选填 */
  courtLabels?: string | null;
  capacity: number;
  signupDeadline?: string | null;
  playType: PlayType;
  /** 分组模式改为开打时（分组向导）选择，建局不再设置；缺省落库 BALANCED */
  defaultMode?: GroupMode;
  /** 混双约束（仅双打）。不传按 false 处理 */
  mixedDoubles?: boolean;
  remark?: string | null;
}
export type UpdateActivityReq = Partial<CreateActivityReq>;

/** GET /activities/:id/share-card */
export interface ActivityShareCardVM {
  activityId: number;
  title: string;
  startAt: string;
  venue: string;
  signedUpCount: number;
  capacity: number;
  hostNickname: string;
}

// ============ 报名 / 候补 / 请假 ============
export interface SignupVM {
  id: number;
  activityId: number;
  user: UserVM;
  status: SignupStatus;
  plusOne: number;
  perGameLevel: SkillLevel | null;
  checkedIn: boolean;
  order: number;
  createdAt: string;
}

export interface CreateSignupReq {
  plusOne?: number;
}

// ============ 参赛者（真人 / 临时 Guest，分组与计分的统一身份）============
export interface ParticipantVM {
  id: number;
  activityId: number;
  userId: number | null; // null = Guest
  isGuest: boolean;
  displayName: string;
  avatarUrl: string | null;
  level: SkillLevel;
  gender: Gender;
  /** 该 Guest 由某条报名的「+1 带人」物化而来；null = 局长现场加的散客 */
  broughtBySignupId: number | null;
  /** 当前天梯分（Guest 恒为 null） */
  rating?: number | null;
  /** 已计入天梯分的有效对局数（Guest 恒为 0） */
  ratedGames?: number;
}

/** POST /activities/:id/participants —— 加临时球友 */
export interface AddGuestReq {
  guestName: string;
  level?: SkillLevel;
  gender?: Gender;
}

/** PATCH /activities/:id/participants/:pid —— 编辑临时球友（含 +1 带人占位）的昵称/水平/性别 */
export interface UpdateGuestReq {
  displayName?: string;
  level?: SkillLevel;
  gender?: Gender;
}

/** POST /activities/:id/checkin —— 批量签到/取消签到 + 设本场水平 */
export interface CheckinReq {
  items: Array<{ signupId: number; checkedIn: boolean; perGameLevel?: SkillLevel }>;
}

/** GET /activities/:id/checkin —— 签到清单（报名名单 + 已加 Guest） */
export interface CheckinListVM {
  signups: SignupVM[];
  guests: ParticipantVM[];
}

// ============ 分组 / 对阵 ============
/** 平衡模式多场分组策略：TIERED=按水平分段（默选，避免高手新手混打） / MIXED_ALL=全员混合强弱配 */
export type BalanceStyle = 'TIERED' | 'MIXED_ALL';

export interface GroupingSettings {
  playType: PlayType;
  mode: GroupMode;
  rotation?: RotationKind; // mode=ROTATION 必填
  courtCount: number;
  rounds: number; // 轮数
  mixedDoubles?: boolean; // 混双约束
  /** 平衡模式多场策略（默认 TIERED 同水平同场优先） */
  balanceStyle?: BalanceStyle;
  /** 固搭组合（参与者 ID 二元组，引擎尽量保其同队） */
  lockedPairs?: [number, number][];
  /** 动态重排时优先安排迟到/累计出场少的球友 */
  prioritizeLate?: boolean;
  /** 智能平衡模式下是否在同级内结合天梯分微调（默认 true；轮转模式忽略） */
  useLadder?: boolean;
  /** 确定性随机种子（测试/重排用） */
  seed?: number;
}

/** POST /activities/:id/grouping/preview */
export interface GroupingPreviewReq extends GroupingSettings {
  participantIds: number[];
}

/** POST /activities/:id/grouping/replan — 保留已开打/已完成轮次，仅重排后续未开始轮次 */
export interface ReplanGroupingReq {
  participantIds: number[];
  lockedPairs?: [number, number][];
  balanceStyle?: BalanceStyle;
  prioritizeLate?: boolean;
  /** 智能平衡模式下是否在同级内结合天梯分微调（默认 true；轮转模式忽略） */
  useLadder?: boolean;
  seed?: number;
}

/** POST /activities/:id/grouping/next-round — 追加后续轮次 */
export interface NextRoundReq {
  participantIds: number[];
  addRounds?: number;
  lockedPairs?: [number, number][];
  balanceStyle?: BalanceStyle;
  prioritizeLate?: boolean;
  /** 智能平衡模式下是否在同级内结合天梯分微调（默认 true；轮转模式忽略） */
  useLadder?: boolean;
  seed?: number;
}

export interface MatchTeamVM {
  team: Team;
  participants: ParticipantVM[];
  /** 队伍总实力（平衡指标用） */
  strength: number;
}
export interface MatchVM {
  /** 草稿态为临时 id（roundIndex-courtNo），确认后为 DB id */
  id: string | number;
  roundIndex: number;
  courtNo: number;
  teamA: MatchTeamVM;
  teamB: MatchTeamVM;
  /** 两队实力差（平衡模式展示「实力差 N」） */
  strengthGap: number;
  status: MatchStatus;
  scoreA: number | null;
  scoreB: number | null;
  winner: Team | null;
}
export interface RoundVM {
  index: number;
  /** 本轮玩法：双打每队 2 人、单打 1 人。前端据此判断某队是否缺人（有人中途离场会留空位） */
  playType: PlayType;
  matches: MatchVM[];
  /** 本轮轮空（休息）的参赛者 */
  byeParticipantIds: number[];
}
export interface ScheduleMetrics {
  totalMatches: number;
  rounds: number;
  /** 人均出场场次（min~max 展示为「4–5」） */
  appearancesMin: number;
  appearancesMax: number;
  /** 平均每轮轮空人数 */
  byePerRound: number;
  /** 重复搭档次数之和：同一对搭档第 2 次起每次计 1（不是「对数」，4 人打 6 轮可以大于总对数 6） */
  repeatPartnerPairs: number;
  /** 重复对手次数之和：口径同上 */
  repeatOpponentPairs: number;
  /** 混双约束下「无法满足男女搭配」的队伍数（0 = 全部满足；仅 mixedDoubles 时有意义） */
  mixedViolations: number;
  /** 最长连续上场轮数（无轮空时等于总轮数） */
  maxConsecutivePlays: number;
  /** 完全相同的对阵（同两队）再次出现的次数 */
  sameMatchupRepeats: number;
  /** 同一对搭档最多搭了几次 */
  maxPartnerCount: number;
  /** 同一对对手最多遇了几次 */
  maxOpponentCount: number;
  /** 平均两队实力差（权重单位） */
  avgStrengthGap: number;
}
export interface GroupingScheduleVM {
  settings: GroupingSettings;
  rounds: RoundVM[];
  metrics: ScheduleMetrics;
}

/** POST /activities/:id/grouping/confirm */
export interface ConfirmGroupingReq {
  schedule: GroupingScheduleVM;
}

/** POST /matches/:id/swap —— 拖拽换人微调 */
export interface SwapPlayersReq {
  participantA: number;
  participantB: number;
}

// ============ 看板 / 计分 ============
export interface BoardVM {
  activityId: number;
  status: ActivityStatus;
  /** 局长 userId：看板自带身份，免得前端为了判断 isHost 再拉一次活动（那条请求一挂，局长就静默变成围观视图） */
  hostId: number;
  currentRound: number;
  totalRounds: number;
  /** 球馆真实场地编号（透传自活动），配合 courtLabel() 把 courtNo 翻成「5 号场」 */
  courtLabels: string | null;
  rounds: RoundVM[];
  /** 轻量化版本号，配合 /board/version 做低流量轮询 */
  version?: string;
  /** 透传活动玩法/模式，看板直接重排/补人时无需额外拉取活动 */
  mode?: GroupMode;
  rotation?: RotationKind;
  mixedDoubles?: boolean;
}

/** GET /activities/:id/board/version — <200B 轻量版本号响应 */
export interface BoardVersionVM {
  activityId: number;
  status: ActivityStatus;
  currentRound: number;
  totalRounds: number;
  version: string;
}

/** POST /matches/:id/score & PATCH（改判） */
export interface ScoreReq {
  scoreA: number;
  scoreB: number;
}

// ============ 结算 / 战绩 ============
export interface TodayRankRowVM {
  rank: number;
  participantId: number;
  userId: number | null;
  displayName: string;
  avatarUrl: string | null;
  /** 个人制：积分；队制：胜场 */
  points: number;
  wins: number;
  losses: number;
  pointDiff: number; // 净胜分
  winRate: number;
  /** 总场次（迟到补人时场均对照用） */
  games?: number;
  /** 场均积分 */
  avgPoints?: number;
  /** 场均净胜分 */
  avgPointDiff?: number;
}
export interface SummaryVM {
  activityId: number;
  mode: GroupMode;
  mvp: TodayRankRowVM | null;
  rank: TodayRankRowVM[];
}

export interface PartnerSummaryVM {
  userId: number;
  displayName: string;
  avatarUrl: string | null;
  games?: number;
  wins?: number;
  losses?: number;
}

export interface UserStatsVM {
  user: UserVM;
  totalGames: number;
  wins: number;
  losses: number;
  winRate: number;
  points: number;
  bestPartner: PartnerSummaryVM | null;
  nemesis: PartnerSummaryVM | null;
  /** 近 N 局积分趋势（用于柱状图） */
  trend: number[];
  /** 近 N 局对局明细（点击趋势展开，倒序，最新在前） */
  recentMatches: RecentMatchVM[];
}

export interface RecentMatchVM {
  matchId: number;
  /** 对局完成时间（ISO 字符串） */
  playedAt: string;
  result: 'WIN' | 'LOSS';
  /** 己方得分 */
  scoreFor: number;
  /** 对方得分 */
  scoreAgainst: number;
  /** 同队队友（不含自己）展示名 */
  partners: string[];
  /** 对手展示名 */
  opponents: string[];
}
