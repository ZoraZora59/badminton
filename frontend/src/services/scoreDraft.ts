import Taro from '@tarojs/taro';

// 计分草稿：+1/−1 过程中的比分实时落到本地缓存，读写均包 try/catch 防止缓存满或脏数据抛未捕获异常。

const STORAGE_KEY = 'badminton_score_drafts';
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

export interface ScoreDraft {
  scoreA: number;
  scoreB: number;
  savedAt: number;
}

type DraftMap = Record<string, ScoreDraft>;

function isValidDraft(v: unknown, now: number): v is ScoreDraft {
  if (!v || typeof v !== 'object') return false;
  const d = v as ScoreDraft;
  return (
    typeof d.scoreA === 'number' &&
    typeof d.scoreB === 'number' &&
    typeof d.savedAt === 'number' &&
    now - d.savedAt < DRAFT_TTL_MS
  );
}

/** 读取全部草稿并剔除过期/脏数据 */
function readAll(now: number): DraftMap {
  try {
    const raw: unknown = Taro.getStorageSync(STORAGE_KEY);
    if (!raw || typeof raw !== 'object') return {};
    const alive: DraftMap = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (isValidDraft(value, now)) alive[key] = value;
    }
    return alive;
  } catch {
    return {};
  }
}

export function loadScoreDraft(matchId: number | string, now = Date.now()): ScoreDraft | null {
  return readAll(now)[String(matchId)] ?? null;
}

export function saveScoreDraft(
  matchId: number | string,
  scoreA: number,
  scoreB: number,
  now = Date.now(),
): void {
  try {
    const map = readAll(now);
    map[String(matchId)] = { scoreA, scoreB, savedAt: now };
    Taro.setStorageSync(STORAGE_KEY, map);
  } catch {
    // 存储配额满等环境异常时静默降级，不阻塞计分操作
  }
}

export function clearScoreDraft(matchId: number | string, now = Date.now()): void {
  try {
    const map = readAll(now);
    delete map[String(matchId)];
    Taro.setStorageSync(STORAGE_KEY, map);
  } catch {
    // 清理异常不阻塞提交后跳转
  }
}
