require('dotenv').config();
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

const { Pool } = pg;

const toPositiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const isTbPreviewBranch = process.env.VERCEL_GIT_COMMIT_REF === 'fix/tb-agent-bridge-preview';
const isTbPreview = process.env.COST_TB_PREVIEW === 'true';
let databaseUrl = process.env.DATABASE_URL;

if (isTbPreviewBranch || isTbPreview) {
  if (process.env.VERCEL_ENV !== 'preview' || !isTbPreview ||
      !process.env.COST_TB_PREVIEW_DATABASE_URL || !process.env.COST_TB_PREVIEW_DB_CA) {
    throw new Error('Cost Structure preview requires a dedicated staging database and verified TLS.');
  }
  let url: URL;
  try {
    url = new URL(process.env.COST_TB_PREVIEW_DATABASE_URL);
  } catch {
    throw new Error('Cost Structure preview database URL is invalid.');
  }
  if (url.protocol !== 'postgresql:' ||
      !/^aws-[0-9]+-ap-southeast-1\.pooler\.supabase\.com$/.test(url.hostname) ||
      url.username !== 'sigactiva_tb_preview.hrphqahroytajufkfkxg' ||
      url.port !== '5432' || url.pathname !== '/postgres' || !url.password ||
      url.search || url.hash) {
    throw new Error('Cost Structure preview refused a database outside its scoped staging connection.');
  }
  databaseUrl = url.toString();
}

if (!databaseUrl) {
  throw new Error('DATABASE_URL env variable is not set');
}

// In serverless production (Vercel), keep pool very small per instance to avoid
// exhausting session-mode poolers.
const defaultPoolMax = process.env.NODE_ENV === 'production' ? 1 : 20;
const configuredPoolMax = toPositiveInt(process.env.DB_POOL_MAX, defaultPoolMax);
const poolMax = process.env.NODE_ENV === 'production'
  ? Math.min(configuredPoolMax, 2)
  : configuredPoolMax;
const poolIdleTimeout = toPositiveInt(process.env.DB_POOL_IDLE_TIMEOUT_MS, 30_000);
const poolConnectionTimeout = toPositiveInt(process.env.DB_POOL_CONNECTION_TIMEOUT_MS, 5_000);

const pool = new Pool({
  connectionString: databaseUrl,
  ...(isTbPreview ? { ssl: { ca: process.env.COST_TB_PREVIEW_DB_CA, rejectUnauthorized: true } } : {}),
  max: poolMax,
  idleTimeoutMillis: poolIdleTimeout,
  connectionTimeoutMillis: poolConnectionTimeout,
});

const adapter = new PrismaPg(pool as unknown as ConstructorParameters<typeof PrismaPg>[0]);

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
}; 

export const prisma = globalForPrisma.prisma ?? new PrismaClient({ adapter });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
