/**
 * 历史天梯分全量重算 / 回填脚本。
 * 走 loadConfig 读取对应环境的 DB（线上库凭证只在服务器 config.prod.yml 里）。
 *
 * 在【服务器】上运行：
 *   cd /www/wwwroot/badminton/backend
 *   pnpm exec tsx scripts/recompute-ratings.ts --env=prod
 * 本地 dev 库自检：
 *   pnpm --filter @badminton/backend recompute:ratings -- --env=local
 */
import { PrismaClient } from '@prisma/client';
import { loadConfig, resolveEnv } from '../src/config';
import { recomputeAllRatings } from '../src/modules/rating/service';

const cfg = loadConfig(resolveEnv());
const prisma = new PrismaClient({ datasources: { db: { url: cfg.database.url } } });

async function main() {
  const res = await recomputeAllRatings(prisma);
  console.log('[rating] 重算完成:', JSON.stringify(res));
}

main()
  .catch((e) => {
    console.error('[rating] 失败：', e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
