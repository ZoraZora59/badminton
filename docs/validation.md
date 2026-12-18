# 验证报告 · 覆盖对账与手动清单

> 原则：**覆盖要被证明，不是被假设。** 下表把每条 v1 用户故事映射到接口与自动化测试。
> 自动化：`pnpm --filter @badminton/backend test`（= `test:unit` 引擎+等级映射纯函数单测，无库可跑；+ `test:api` E1–E8 接口走查/负向守卫 + 跨局战绩单测，连真实 `badminton_dev`）；前端 `pnpm --filter @badminton/frontend test`（红线文案清洗、时区格式化、请求包装器）；UI 门禁 `pnpm --filter @badminton/frontend verify:ui`（微信开发者工具，DOM 断言 + console error=0 + 报名回归路径）。
> 图例：✅ 接口+自动化测试覆盖 · 🟡 接口已实现+前端页面有，自动化未专项断言 · ⚪ v1 可选/后置未做。
> UI 框架：全站已统一为「顶部小 header + 主体 + 底部常驻 tab」，详见 [`ui-framework-unification-2026-06-25.md`](./ui-framework-unification-2026-06-25.md)（含待真机验证项）。

## Loop Engineering 对账

| 闭环 | 覆盖用户故事 | 核心完成态 | 工程证据 | 体验证据 | 状态 |
|---|---|---|---|---|---|
| 报名签到闭环 | E3 / E4 | 球友完成报名、候补、请假（含二次确认）、自助签到；局长完成三类名单确认、批量签到、候补补位（自动勾选）、Guest、本场水平确认（`dirtyRef` 草稿防覆写），并产出分组输入 `participants` | 历史 `backend/test/api.test.ts`（注意：历史 `leave` 用例仅测候补态 `p5`，正选请假补位尚未补测）；本次未连接 DB 跑 `test:api` | `activity` 三类头像墙与二次确认；`checkin` 整行点击热区与草稿保护（**未运行 DevTools `verify:ui` 与真机验收**） | 🟡 |

详细编制见 [`loop-engineering.md`](./loop-engineering.md)。该闭环的接口覆盖和页面入口均已落地；每次发布前仍需用微信开发者工具或真机复验三类头像墙、自助签到、签到页和分组输入是否一致。

## E1 登录与个人资料
| 故事 | 接口 | 测试/页面 | 状态 |
|---|---|---|---|
| US-1.1 微信一键登录（openid 持久） | `POST /auth/login`（mock+wechat 两路） | api.test「E1 1:1」断言新建用户、WechatAccount↔User 1:1 | ✅ |
| US-1.2 维护昵称/头像/性别/默认水平 | `PATCH /users/me` | api.test 改昵称+默认水平并回读；前端 `me` 页 chooseAvatar+nickname 写入我们的 User | ✅ |
| US-1.3 我的报名历史/个人中心 | `GET /activities`（我参与的） | 前端 `home`/`me`；自动化未专项断言历史列表 | 🟡 |

## E2 建局与分享
| 故事 | 接口 | 测试/页面 | 状态 |
|---|---|---|---|
| US-2.1 建局表单 | `POST /activities` | api.test 建局→status=SIGNUP、局长默认报名；`create` 页（**开打/结束时间均必填，结束需晚于开打，默认开打+2h；`endAt` 模型/接口/分享卡早已支持，本次补上表单入口**） | ✅ |
| US-2.2 活动分享卡 | `GET /activities/:id/share-card` | **建局成功后自动弹出分享卡预览**（`ShareCard` 弹层：标题/时间/地点/已报-上限/CTA）；`activity` 页「分享球局」复用同卡；转发走 useShareAppMessage | ✅ |
| US-2.3 编辑/取消活动 | `PATCH /activities/:id`、`POST /activities/:id/cancel` | api.test「G1」非局长 cancel/PATCH → 403 且活动状态不受影响；「R1」局长空 body 取消 → CANCELLED | ✅ |
| US-2.4 首页球局单列表 + 空态 | `GET /activities`（`ActivityVM` 新增 `updatedAt`） | `home` 页**去掉三态筛选栏**，改为单列表（进行中 → 报名中 → 已结束；组内按 `updatedAt` 倒序＝最新有状态变化的在最上面，已结束沉底并画「已结束」分隔线，已取消不进列表）；排序与分隔位置抽到 `frontend/src/utils/activity.ts`，`frontend/test/activity.test.ts` 14 条单测锁定（含缺 `updatedAt` 时的降级）；后端 `api.test` 断言 `updatedAt` 出到 VM 且编辑后前进；卡片右上角标签仍表达状态；v1 不做口令/粘贴框，空态误导文案已移除（改为「分享给球友一起打」） | ✅ |

## E3 报名 / 候补 / 请假
| 故事 | 接口 | 测试/页面 | 状态 |
|---|---|---|---|
| US-3.1 报名/取消 | `POST /activities/:id/signups`、`DELETE …/signups/me` | api.test 报名=SIGNED_UP、取消触发补位 | ✅ |
| US-3.2 满员自动候补 + 自动补位 | 同上（service 内 autofill） | api.test p4 满员→WAITLIST，p3 取消→p4 自动转正；seed 活动2 = 8 正选+2 候补 | ✅ |
| US-3.3 带朋友 +1 | `POST …/signups {plusOne}` | 占位计数含 +1（capacity 计算）；`activity` 页「+1 带人」**点击弹确认选「带1人/带2人」**。**+1 在签到页自动物化成归属带人者的 Guest 行**（`broughtBySignupId`，幂等），局长现场补名字/本场水平、可移除（移除即回收 `plusOne`）；api.test「E3+」覆盖物化/幂等/改名/移除 | ✅ |
| US-3.4 请假 | `POST …/signups/me/leave` | 历史 `api.test` 仅覆盖候补记录请假，正选请假触发补位尚未专项自动化测试；前端 `activity` 页已加请假/取消报名二次确认 | 🟡 |
| US-3.5 头像墙三类名单 | `GET /activities/:id/signups` | `activity` 页**三区块头像墙**：已报名/候补/请假，各区块头像+昵称+人数，超 8 人折叠 +N。**+1 带人在已报名/候补里按真实身位画虚位影位**（表头人数=身位口径，与卡片「已报名 N」一致）；请假不带 +1 入场 | ✅ |

## E4 签到与出勤
| 故事 | 接口 | 测试/页面 | 状态 |
|---|---|---|---|
| US-4.1 局长勾签到 | `POST /activities/:id/checkin` | api.test 批量签到=200；`checkin` 页 | ✅ |
| US-4.2 自助签到 | `POST /activities/:id/checkin/me` | 非局长在 `activity` 页「我已到场·签到」自助签到（可撤销）；局长 `checkin` 页可见结果并调整；api.test「E4.2」覆盖撤/签开关 + 请假者被拒 | ✅ |
| US-4.3 临时球友 Guest | `POST /activities/:id/participants`、`PATCH/DELETE …/participants/:pid` | api.test 加 Guest（isGuest=true，无 openid）；Guest 与 +1 占位均可改名/**改性别**/改本场水平/移除（仅局长；已进对阵不可删）。**加人/改人统一走 `GuestSheet` 弹层，加人时即可选性别与水平；性别用于混双配队，补齐了此前 Guest 只能 UNKNOWN 的入口缺口** | ✅ |
| US-4.4 确认/调整本场水平 | checkin `perGameLevel` | api.test 设本场水平；`checkin` 页点 LevelSheet | ✅ |
| US-4.5 候补补位 | `POST …/signups/:signupId/promote` | 自动补位 api.test E3；手动补位 api.test「G2」：局长 promote 候补转正（满员也转正=允许超员、局长拍板）、非局长 403、非候补记录 409；严格队列语义见「G4」（队首带 +1 塞不下即停、不跳位） | ✅ |

## E5 双打分队分组 ★
| 故事 | 接口 | 测试/页面 | 状态 |
|---|---|---|---|
| US-5.1 从签到名单选人 | `GET /activities/:id/participants` | api.test 物化参赛者（真人+Guest）；`grouping` 向导**①选人步骤**默认全选、可点头像排除未上场者 | ✅ |
| US-5.2 智能平衡 | `POST …/grouping/preview {mode:BALANCED}` | engine.test：两边实力接近、**多轮之间轮换搭档/对手、无完全相同的对阵**（旧引擎每轮阵容原样重复，见 [engine-eval](./engine-eval/README.md) C0/C1）；rating.test 覆盖天梯分在同级内微调有效权重且不跨级反转、`useLadder` 默认开启可关、`confirmGrouping` 校验 `participantId` 归属当前活动；api.test 平衡预览 | ✅ |
| US-5.3 自动轮转 美式/墨式 | preview `{mode:ROTATION, rotation}` + `/grouping/replan` + `/grouping/next-round` | engine.test 美式搭档零重复/对手均摊/拦一边倒对局、墨式按 standings 锁场地且场内按归一化积分拆队；看板支持「重排后续轮次 / 再加 1 轮」消费实时积分 | 🟡 |
| US-5.4 场地数/轮数/混双/分层/固搭 | preview settings (`balanceStyle`, `lockedPairs`, `prioritizeLate`) | `grouping` 向导收拢为 2 步（折叠已继承参数、新增 `TIERED`/`MIXED_ALL` 分层切换与双打固搭）；12 轮 4 男 4 女混双保持 0 违例；修复 `R{r.index}` 与换位即时重算 | 🟡 |
| US-5.5 点选换位微调（算法给草稿，人拍板） | `POST /matches/:id/swap`（确认后）+ `grouping` 页草稿态本地交换 | api.test swap：场上↔轮空对调生效；**交互为「选中一人再点另一人(含轮空席)交换」，页面文案与之一致（不再出现"拖拽"误导）** | ✅ |
| US-5.6 场地×轮次看板预览 | preview 返回 rounds | api.test 校验 rounds/每轮场次/队伍人数/轮空数 | ✅ |
| US-5.7 混双约束（可选） | preview `mixedDoubles`（**建局阶段开启**） | 引擎按性别组队（一男一女，UNKNOWN 视作可搭配）且**轮空时照顾性别配平**，违例数压到「轮空公平约束下的理论下界」；不可满足时 `metrics.mixedViolations` 报违例队数、前端明确提示并可换位调整；engine.test「4男4女→0 / 5男5女→0 / 5男4女 9 轮→下界 4 / 含 Guest 可配平→0 / 男男队在男生间均摊」 | ✅ |

> 2026-09-16 分组引擎重写（评测驱动）：按「出场均衡（任意一轮散场都公平）→ 体力（连打/连续轮空）→ 不重复搭档与对阵 → 混双 → 实力差」的优先级重写 `engine.ts`，
> 用 `backend/scripts/eval-engine.ts` 在 4485 个场景 × 5 个 seed 上量化评测、迭代 21 版，并经独立代码审查（12 条问题已修）。
> 分组预览接口的 `participantIds` 新增上限 200（引擎在请求里同步计算）。完整评测报告、迭代记录、剩余未达标的取舍分析见
> [`engine-eval/README.md`](./engine-eval/README.md)。分组预览页删掉了口径错误的「重复搭档 N 对 · 重复对手 N 对」一行（数字其实是重复次数之和，
> 4 人打 6 轮会显示「重复对手 18 对」）；新增指标只在接口透出，页面不加信息。**未经真机 / 微信开发者工具验证**分组页展示。

## E6 对阵看板与计分
| 故事 | 接口 | 测试/页面 | 状态 |
|---|---|---|---|
| US-6.1 看板 + 轮空提示 | `GET /activities/:id/board` | api.test 确认后看板 totalRounds；`board` 页轮次切换+轮空；当前轮下方新增「完整赛程」总览（每轮各场地对阵/比分/轮空一屏可扫，点任意轮切换查看），开赛前不再一屏只有一轮 | ✅ |
| US-6.2 大字比分+大按钮计分定胜负 | `POST /matches/:id/score` | 计分页默认露出数字输入 + 左/右队 21 快捷预设 + `+1/-1` + `setKeepScreenOn` 防息屏 + 单一主按钮，围观者隐藏计分按钮 | 🟡 |
| US-6.3 改判 | `PATCH /matches/:id/score` | 看板已结束对局对局长/参与者可点击进计分页改判（提交前弹 `showModal` 二次确认） | 🟡 |
| US-6.4 我今天打几场/下一场 | board（`BoardVM` 新增 `version` / `mode`）+ `GET /board/version` | `board` 页 12s 轻量版本轮询 + 下拉刷新迁移至 `PageFrame` ScrollView + 空轮次保护 + 名单弹层新增临时球友与一键重排后续/再加 1 轮。**未经真机/DevTools 验证** | 🟡 |
| US-6.5 对局计时（可选） | — | v1 未做 | ⚪ |

> 2026-07-18 计分体验加固：
> ① 计分/改判权限从「仅局长」放开为「局长或本局任一参赛球友（含轮空者）」，避免局长忙不过来；非参与者仍 403，换人/结束活动仍仅局长（api.test 覆盖：参与球友 PATCH 改判生效、请假者计分 403、非局长换人 403）。
> ② `scoring` 页未提交的比分实时写入本地草稿（`frontend/src/services/scoreDraft.ts`，按 matchId 存、24 小时过期）：锁屏、小程序被系统回收、onShow 重刷都会自动恢复并提示「已恢复未提交的比分」；提交成功即清草稿；若他人已抢先确认，以服务端比分为准并提示「该局比分已有人确认」。前端 `test/scoreDraft.test.ts` 5 例覆盖恢复/多局隔离/清除/过期清理/脏数据兜底。

## E7 结算与战报
| 故事 | 接口 | 测试/页面 | 状态 |
|---|---|---|---|
| US-7.1 今日榜（智能平衡/个人积分制） | `GET /activities/:id/summary` | `rankSummaryRows`（轮转按场均分/场均净胜分、竞赛并列名次 `1,1,3`）；`summary` 页高亮「我」且仅局长可点「结束活动」 | 🟡 |
| US-7.2 本场 MVP | summary.mvp | api.test mvp 非空 | ✅ |
| US-7.3 战报分享卡 | summary 数据 | `summary` 页**战报分享卡预览**（`ShareCard` 弹层：活动名+日期+MVP+今日榜 TOP3），转发走 useShareAppMessage | ✅ |

## E8 个人战绩
| 故事 | 接口 | 测试/页面 | 状态 |
|---|---|---|---|
| US-8.1 累计战绩（局数/胜率/积分/最佳搭档/难兄难弟/趋势/天梯分） | `GET /users/:id/stats`、`GET /users/me` | 排除已取消活动、`finishedAt ?? createdAt` 排序、`pickTop` 要求 `wins>=1`、`pickWorstPartner` 循环内跳过最佳且 `losses>=1`、`profile` `+8` 时间、`player` 返回键移出状态栏、TA 名称替换硬编码「我」；`rating.test` 覆盖天梯分仅统计非取消 `BALANCED` 满编完赛局、单双打共用、改判/取消重算闭环 | 🟡 |
| US-8.2 分享战绩 | 同上 | `profile` 页分享 | ✅ |
| US-8.3 只读查看他人战绩 | `GET /users/:id/stats`（免登录） | `profile?id=` 只读 | ✅ |

## E9 开打后名单可变更（2026-08-26 新增）

> 现场真实痛点：确认开打后阵容就锁死了，而「老李 9 点得走」「隔壁球友临时跑来」每场都在发生。

| 能力 | 接口 | 测试/页面 | 状态 |
|---|---|---|---|
| 提前离场 | `POST /activities/:id/participants/:pid/withdraw` | 只动**还没打的** PENDING 对局；本轮轮空席有人就顶替（出场最少 → id 最小，确定性）；没人可顶**留空位不撤场**；只有某队被摘成 0 人才整场撤掉 | ✅ |
| 中途归队 | `POST …/participants/:pid/rejoin` | 优先补进缺人的队（开混双时偏好异性搭档，凑不出不阻断）；本轮无空位进轮空席；**整轮被撤空且轮空席够开一场时就地重开一场** | ✅ |
| 本轮换人 | `POST /matches/:id/swap` | 看板上局长可点选互换（含轮空席）。注意**只在同一轮内生效** | ✅ |
| 场地真实编号 | `Activity.courtLabels` | 建局选填「5,6,12」，看板/赛程/分组预览/计分页统一走 shared 的 `courtLabel()`；不填回落序号 | ✅ |

`backend/test/roster.test.ts` 8 例，断言的是**数据库真实状态**而非状态码：顶替者选择、留空位、摘空才撤场、
空轮次里的人能摘能回、归队补空位的挑选规则、成对离场后重开一场并能正常记分、以及 403/409/404 守卫。
每条都复核「已结束对局的比分与 MatchPlayer 一个字没动」。

**并发安全**：InnoDB REPEATABLE READ 下事务内重读仍是旧快照，所以所有碰 `MatchPlayer`/`Match` 的写
都把 `status=PENDING` 写进 WHERE（`updateMany`/`deleteMany`），影响行数为 0 即 409 回滚；
`create` 无法条件写，改为先用一次 no-op 条件写拿行锁。已实测该守卫既拦得住也不误伤。

**已知边界（不要写成「已完全解决」）**：
- 缺人的场次（如 `1v2` 残局）**照样能进入计分**并进今日榜与跨局基础战绩，但**天梯分重算已自动跳过缺人对局**（需双打 2v2 / 单打 1v1 满编才计入天梯分）。
- 已结束或已取消的活动已拦截 `confirmGrouping` 与 `scoreMatch`；`confirmGrouping` 已校验全部 `participantId` 必须属于当前活动。
- 一轮里若既有已打完的对局、又有被撤掉的场次，该轮会被当作历史冻结，撤走的人会留在它的轮空名单里（仅展示层残留）。
- 上述能力**均未经真机 / 微信开发者工具验证**。

## 红线核对
- 🔴 不碰钱：无任何支付/费用字段（建局表单、结算均无金额）；建局备注占位文案**及 seed 种子数据**均已去除「AA 现场结」等暗示付款措辞（DevTools 可视化验收时发现 seed remark 仍含 AA，已改为「自带球拍，提前 10 分钟到场热身」并重灌 dev 库），代码与种子全局无 AA/费用/付款文案。**展示层红线护栏**：`utils/format.ts#cleanRemark` 在前端剔除备注里含 AA/费用/付款/现场结/收费/元每人 等小句——即便线上脏数据仍含 AA，小程序也不会渲染（活动详情「自带球拍，AA 现场结。」→「自带球拍。」），已随版本上线，**彻底满足「小程序内不出现 AA」**。数据层另备一次性脚本 `backend/scripts/fix-prod-aa.ts`（`pnpm fix:aa --env=prod` 在服务器跑）做根因清理；线上 `badminton` 库凭证仅在服务器侧。
- 🔴 不做球队/俱乐部：纯活动模型，无成员管理/入队。
- ⏳ 跨局排行榜、订阅消息：v1.5 后置，未实现（符合范围）。

## 自动化测试结果

```
pnpm --filter @badminton/backend test:unit   # 无需数据库（最近一次离线实测全绿，共 64 例）
  ✓ test/engine.test.ts (52 tests)         # C0–C17 + 随机矩阵 + 大规模耗时 + 12轮混双/分层/固搭/增量重排/墨式积分
  ✓ test/levels.test.ts (7 tests)          # shared 非线性等级映射与木桶战力
  ✓ test/stats-summary.test.ts (5 tests)   # 榜单口径/并列名次/搭档聚合/finishedAt/共享红线词表

pnpm --filter @badminton/backend test:api    # api+stats+roster（需本机 config.local.yml + dev 库；当前环境缺 config.local.yml 未运行）

pnpm --filter @badminton/frontend test       # 前端单测（离线实测全绿）
  ✓ test/activity.test.ts / test/api.test.ts / test/format.test.ts / test/scoreDraft.test.ts
```

> **诚实边界**：当前本地无 `backend/config/config.local.yml` 与微信上传私钥（`frontend/ci/private.*.key`），且 DevTools `verify:ui` 在 36.6.0 下结构性失效，因此 `test:api`、线上库迁移与部署、小程序上传、DevTools 门禁及真机验证**均未运行**。

CI：`.github/workflows/ci.yml` 每次 push master 跑 shared 构建 + 前端 typecheck/test + 后端构建/test:unit（留痕）；本地 pre-push 钩子（`scripts/git-hooks/`）跑同一套。

种子数据：`pnpm db:seed` 生成「周六晚·高手羽你局」（进行中，含今日榜）与「周日上午·新手友谊赛」（8 正选+2 候补），人物对齐设计稿（林丹丹/王小明/陈大锤…）。

## 微信小程序手动验证清单

> 运行态需微信开发者工具（无法 headless）。后端先 `pnpm dev`，前端 `pnpm build:weapp` 后用开发者工具打开 `frontend/dist/`，本地设置勾「不校验合法域名」。

1. **登录/资料**：首次进入自动登录；「我的」页用 chooseAvatar 选头像、填昵称、选默认水平 → 保存 → 重进仍在（写入我们的 User）。
2. **建局 → 分享卡**：首页 + → 填表（玩法/默认模式/**混双开关仅双打可选**；备注占位无 AA/费用）→ 发布 → **进入活动详情自动弹出分享卡预览**（标题/时间/地点/玩法·混双·模式/已报-上限/「点我报名」）→ 转发给球友。
3. **三类名单/报名/候补/+1**：换账号点分享进入 → 报名；把人数填满验证「满员候补」；取消一人看候补自动补位；「+1 带人」弹确认选带1/2人；活动详情看到**已报名/候补/请假三区块头像墙**，且 **+1 在已报名/候补里多出一个虚位影位（「XX带」）**，人数与卡片「已报名 N」一致。
4. **自助签到 + +1 显形**：非局长在活动详情点「我已到场·签到」（可撤销）；局长进签到页，**带 +1 的球友下方自动出现「XX的朋友」占位行**，可点击编辑昵称/性别/本场水平、✕ 移除（移除即把带人者「带 N 人」减 1）；勾人/加临时球友 → 「确认参赛 · 去分组」，**确认人数已含 +1**。
5. **分组向导**（玩法/模式/场地/混双默认沿用建局设置，可现场调整）：①选人（默认全选、可排除）→ ②玩法 → ③模式（带说明）→ ④设置（场地/轮数）→ 生成 → ⑤看板（赛程总览+各轮对阵，混双开启时看违例提示）→ 点选两人(含轮空席)换位 → 确认开打。
6. **看板/计分**：进行中场地「进入计分」→ 大按钮 +1/确认胜负 → 返回看板看比分 → 改判验证。
7. **结算/战报卡**：本场结算看今日榜+MVP → 「生成战报分享卡」弹出战报预览（活动名+日期+MVP+TOP3）→ 晒到群；「战绩」Tab 看累计局数/胜率/积分/趋势图（新用户显示空态+「去报名/发起球局」CTA）。

切真机登录：把 `backend/config/config.local.yml` 的 `auth.mode` 改为 `wechat`（appId/appSecret 已填）后重启后端。

## 线上部署验证（阿里云 · 宝塔）

后端已部署到阿里云并通过公网 HTTPS 验证（详见 [`deploy.md`](./deploy.md)）：

| 验证项 | 结果 |
|---|---|
| `GET https://badminton.zorazora.cn/api/health` | ✅ 200 |
| 免登录 `GET /api/activities/2/share-card` | ✅ 返回种子活动 |
| 鉴权 `GET /api/users/me`（prod JWT 签发） | ✅ 林丹丹 |
| `GET /api/activities` | ✅ count=2 |
| `GET /api/activities/2/board` | ✅ ONGOING · 4 轮 |
| `GET /api/activities/2/summary` | ✅ MVP=孙六 · 9 人榜 |
| `GET /api/users/:id/stats` | ✅ 2 局 · 胜率 0.5 |
| HTTP→HTTPS 301 跳转 | ✅ |

链路：nginx(443, Let's Encrypt) → 反代 `/api` → pm2 `badminton-backend`(127.0.0.1:3010, env=prod, auth=wechat) → MySQL 内网 127.0.0.1:3204 **库 badminton**（线上库，已 push schema + seed 数据）。验证用的是真正的线上 `badminton` 库，非 dev 库。本次混双特性新增的 `Activity.mixedDoubles` 列已通过 SSH 在线上库补齐（`tinyint(1) NOT NULL DEFAULT 0`，与 dev 一致），对旧代码向后兼容，待新代码部署后生效。

**本地版本记录**：`frontend/ci/version.json` 记录最近上传版本号为 `0.1.36`（已通过微信开发者工具官方 CLI 上传开发版，主包 `541.5 KB` / `554,513 B`）。

**微信开发者工具模拟器实测（DevTools MCP，`v0.1.35` / `v0.1.36`）**：已打开 `pages/home/index`、`pages/player/index?id=14`、`pages/profile/index`、`pages/me/index` 与 `pages/activity/index?id=17` 并逐张截图核验——`v0.1.36` 战绩页（`profile` / `player`）已重塑为柔光 Hero + 圆角容器裁切 + 3 列战绩一体卡 + 居中 `?` 拍档卡 + 绿/雾灰胶囊得分趋势 + 默认展示前 3 局近期对局 + 内容流分享按钮，`me` 页同步柔光过渡，`中羽 L2` 与 `天梯 996` 并排无溢出、顶部胶囊与底栏无遮挡，console 0 error；`checkin` 与 `grouping`（天梯副标题、选人/预览与「天梯同级微调」开关）为避免触发线上历史活动 GET 写副作用未在线上已结束局打开，留待下次建局时在端上点验。

**最后一步（仅你能在微信后台做）**：request 合法域名加 `https://badminton.zorazora.cn`，再把开发版设为「体验版」即可真机验证。

## ⚠️ `verify:ui` 门禁现状（2026-08-25 查实）

`pnpm --filter @badminton/frontend verify:ui` **已结构性失效，不是临时故障**：
本机微信开发者工具为 **36.6.0**，而 `miniprogram-automator` 全网最新版就是 **0.12.1（最后发布 2023-11-07）**。
DevTools 36.x 已把自动化迁到 MCP 接口（安全设置里的「复制 MCP 配置」、`<userDir>/<hash>/Default/mcp.json`），
旧的 `cli auto --auto-port` 只剩向后兼容空壳：命令被接受、返回 `✔ auto`，但**端口永远不绑定**。

已排除（勿重复排查）：登录态正常（`cli islogin` → `{"login":true}`）、安全设置全开、项目能正常打开、
等 120 秒无效、`--trust-project` 无效、完全退出 IDE 后由 auto 全新拉起也无效。
诊断要加 `--debug`——`miniprogram-automator` 的 `launch()` 把 spawn 的 `stdio` 设成了 `ignore`，原始报错被吞。

**因此 CLAUDE.md 里「上传小程序前先跑 verify:ui」这条规则目前无法执行**，
涉及报名签到闭环的改动只能靠人工在开发者工具里看渲染。要恢复自动门禁，
需把 `frontend/ci/automator-verify.cjs` 改写到 DevTools 的 MCP 接口上（独立任务）。
