import { describe, it, expect } from 'vitest';
import { cleanRemark, fmtRange, fmtCardTime, greetingText, initial } from '../src/utils/format';

// ---------------------------------------------------------------------------
// cleanRemark：「v1 不碰钱」红线在展示层的唯一防线。
// 逐分支锁定 format.ts 内 REDLINE_RE 的实际匹配集：
//   /AA|现场结|费用|付款|收费|算账|凑钱|￥|元\s*\/\s*人|人均.*?元/i
// 按中文标点切句后仅剔除命中红线的小句，其余保留并用「，」重连、句尾补「。」。
// ---------------------------------------------------------------------------
describe('cleanRemark 红线护栏', () => {
  describe('REDLINE_RE 各正则分支（每分支至少一例）', () => {
    it('AA（含 i 标志的小写 aa）', () => {
      expect(cleanRemark('AA制')).toBe('');
      expect(cleanRemark('aa制均摊')).toBe('');
    });
    it('现场结', () => {
      expect(cleanRemark('打完现场结一下')).toBe('');
    });
    it('费用', () => {
      expect(cleanRemark('费用另说')).toBe('');
    });
    it('付款', () => {
      expect(cleanRemark('记得付款')).toBe('');
    });
    it('收费', () => {
      expect(cleanRemark('本场收费')).toBe('');
    });
    it('算账', () => {
      expect(cleanRemark('结束后一起算账')).toBe('');
    });
    it('凑钱', () => {
      expect(cleanRemark('大家凑钱订场')).toBe('');
    });
    it('￥（全角人民币符号）', () => {
      expect(cleanRemark('￥30')).toBe('');
    });
    it('元/人（斜杠两侧允许空白）', () => {
      expect(cleanRemark('30元/人')).toBe('');
      expect(cleanRemark('30 元 / 人')).toBe('');
    });
    it('人均X元（人均…元，中间任意内容）', () => {
      expect(cleanRemark('人均30元')).toBe('');
      expect(cleanRemark('人均三十元')).toBe('');
    });
  });

  it('混合备注：只剔除红线小句，正常小句保留', () => {
    expect(cleanRemark('自带球拍，费用AA，欢迎新手')).toBe('自带球拍，欢迎新手。');
  });

  it('纯红线备注：全部小句被剔除，返回空串', () => {
    expect(cleanRemark('AA制，人均30元。')).toBe('');
  });

  it('无红线备注：内容保留（标点会被规整为「，」分隔 + 句尾「。」）', () => {
    // 注意：实现并非严格「原样返回」——切句后统一用「，」重连并补句号，
    // 这里锁定该现状语义。
    expect(cleanRemark('自带球拍，欢迎新手')).toBe('自带球拍，欢迎新手。');
    expect(cleanRemark('带好球拍。')).toBe('带好球拍。');
    // 空格不是切句符，整句视为一个小句
    expect(cleanRemark('自带球拍 欢迎新手')).toBe('自带球拍 欢迎新手。');
  });

  it('空串 / undefined / null 兜底返回空串', () => {
    expect(cleanRemark('')).toBe('');
    expect(cleanRemark(undefined)).toBe('');
    expect(cleanRemark(null)).toBe('');
  });

  it('新增红线词：支付 / 结算 / 价格 / 收款 / ¥ 与 AA 词边界（不误伤 Aaron / SaaS）', () => {
    expect(cleanRemark('活动结束后结算')).toBe('');
    expect(cleanRemark('球票价格另议')).toBe('');
    expect(cleanRemark('现场支付即可')).toBe('');
    expect(cleanRemark('请找管理员收款')).toBe('');
    expect(cleanRemark('¥30')).toBe('');
    expect(cleanRemark('欢迎 Aaron，一起打球')).toBe('欢迎 Aaron，一起打球。');
    expect(cleanRemark('SaaS 球友交流群')).toBe('SaaS 球友交流群。');
  });
});

describe('initial 头像首字提取', () => {
  it('正常中文/英文与 emoji 代理对不被截断成乱码', () => {
    expect(initial('小明')).toBe('小');
    expect(initial('  Alex')).toBe('A');
    expect(initial('🏸小明')).toBe('🏸');
    expect(initial('   ')).toBe('?');
    expect(initial('')).toBe('?');
  });
});

// ---------------------------------------------------------------------------
// 时间格式化：UTC ISO 输入 → 固定 +8（Asia/Shanghai）输出，不依赖设备时区。
// ---------------------------------------------------------------------------
describe('fmtCardTime / fmtRange 固定 +8 输出', () => {
  // 卡片时间必须带月日：只报星期的话，「这周六」和「下周六」的局在首页长得一模一样。
  it('fmtCardTime：不跨日（UTC 11:00 → 北京 6月27日 周六 19:00）', () => {
    expect(fmtCardTime('2026-06-27T11:00:00.000Z')).toBe('6月27日 周六 19:00');
  });

  it('fmtCardTime：跨日边界（UTC 周六 17:30 → 北京 周日 01:30，月日也跟着跨到 28 日）', () => {
    expect(fmtCardTime('2026-06-27T17:30:00.000Z')).toBe('6月28日 周日 01:30');
  });

  it('fmtCardTime：跨月跨年边界（UTC 12-31 16:30 → 北京 1月1日 周五 00:30）', () => {
    expect(fmtCardTime('2026-12-31T16:30:00.000Z')).toBe('1月1日 周五 00:30');
  });

  it('fmtRange：不跨日（含结束时间）', () => {
    expect(fmtRange('2026-06-27T11:00:00.000Z', '2026-06-27T13:00:00.000Z')).toBe(
      '6月27日 周六 19:00–21:00',
    );
  });

  it('fmtRange：结束时间缺省时只输出开始', () => {
    expect(fmtRange('2026-06-27T11:00:00.000Z')).toBe('6月27日 周六 19:00');
    expect(fmtRange('2026-06-27T11:00:00.000Z', null)).toBe('6月27日 周六 19:00');
  });

  it('fmtRange：跨日边界（北京 23:00 开打、次日 01:00 结束，头部仍按开始日）', () => {
    expect(fmtRange('2026-06-27T15:00:00.000Z', '2026-06-27T17:00:00.000Z')).toBe(
      '6月27日 周六 23:00–01:00',
    );
  });

  it('fmtRange：跨年边界（UTC 12-31 16:30 → 北京 1月1日 00:30）', () => {
    expect(fmtRange('2026-12-31T16:30:00.000Z')).toBe('1月1日 周五 00:30');
  });
});

// ---------------------------------------------------------------------------
// greetingText：首页第一屏第一行字。同样固定 +8，不看设备时区——
// 用本机时区判断的话，出国/改系统时区的用户早上八点会看到「晚上好」。
// 入参用 UTC 时刻表达，注释里标出它对应的北京时间。
// ---------------------------------------------------------------------------
describe('greetingText 固定 +8 分档', () => {
  /** 北京时间 h:mm（当天）对应的 UTC 时刻 */
  const cnAt = (h: number, m = 0) =>
    new Date(Date.UTC(2026, 5, 27, h - 8, m));

  it('深夜档：北京 00:00 / 04:59 / 23:00 / 23:59', () => {
    expect(greetingText(cnAt(0))).toBe('夜深了，明早再开打');
    expect(greetingText(cnAt(4, 59))).toBe('夜深了，明早再开打');
    expect(greetingText(cnAt(23))).toBe('夜深了，明早再开打');
    expect(greetingText(cnAt(23, 59))).toBe('夜深了，明早再开打');
  });

  it('早上档：北京 05:00 / 08:59', () => {
    expect(greetingText(cnAt(5))).toBe('早上好，热身走起');
    expect(greetingText(cnAt(8, 59))).toBe('早上好，热身走起');
  });

  it('上午档：北京 09:00 / 10:59', () => {
    expect(greetingText(cnAt(9))).toBe('上午好，约个下午局');
    expect(greetingText(cnAt(10, 59))).toBe('上午好，约个下午局');
  });

  it('中午档：北京 11:00 / 12:59', () => {
    expect(greetingText(cnAt(11))).toBe('中午好，记得补水');
    expect(greetingText(cnAt(12, 59))).toBe('中午好，记得补水');
  });

  it('下午档：北京 13:00 / 17:59', () => {
    expect(greetingText(cnAt(13))).toBe('下午好，准备开打');
    expect(greetingText(cnAt(17, 59))).toBe('下午好，准备开打');
  });

  it('晚上档：北京 18:00 / 22:59', () => {
    expect(greetingText(cnAt(18))).toBe('晚上好，球馆见');
    expect(greetingText(cnAt(22, 59))).toBe('晚上好，球馆见');
  });

  it('跨日：UTC 当天 16:00 已是北京次日 00:00，按次日凌晨算', () => {
    // Date.UTC(2026,5,27,16) → 北京 2026-06-28 00:00
    expect(greetingText(new Date(Date.UTC(2026, 5, 27, 16)))).toBe('夜深了，明早再开打');
    // 北京 08:00 = UTC 00:00：设备时区若被当成 UTC，会误判成「夜深了」
    expect(greetingText(new Date(Date.UTC(2026, 5, 27, 0)))).toBe('早上好，热身走起');
  });

  it('不传参时用当前时间，返回非空文案（不含红线词）', () => {
    const s = greetingText();
    expect(s.length).toBeGreaterThan(0);
    expect(cleanRemark(s)).not.toBe('');
  });
});
