/**
 * v1 不碰钱红线护栏 —— 前后端与运维脚本唯一词库来源（无 lookbehind，兼容 ES2017）
 */
export const REDLINE_KEYWORDS = [
  'AA',
  '现场结',
  '费用',
  '支付',
  '付款',
  '收费',
  '算账',
  '凑钱',
  '收款',
  '缴费',
  '充值',
  '结算',
  '价格',
  '均摊',
  '摊钱',
  '￥',
  '¥',
  '元/人',
  '人均X元',
] as const;

export const REDLINE_RE =
  /(?:^|[^A-Za-z0-9])AA(?:[^A-Za-z0-9]|$)|现场结|费用|支付|付款|收费|算账|凑钱|收款|缴费|充值|结算|价格|均摊|摊钱|[￥¥]|元\s*\/\s*人|人均.*?元/i;

export function hasRedline(text?: string | null): boolean {
  if (!text) return false;
  return REDLINE_RE.test(text);
}

/**
 * 剔除备注里命中不碰钱红线的小句，保留其余正常内容并用「，」重连、句尾补「。」
 */
export function cleanRemark(remark?: string | null): string {
  if (!remark) return '';
  const clauses = remark
    .split(/[，,。；;、\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((c) => !REDLINE_RE.test(c));
  return clauses.length ? `${clauses.join('，')}。` : '';
}
