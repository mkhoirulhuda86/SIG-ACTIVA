require('dotenv').config();
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

const { Pool } = pg;

const toPositiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

if (!process.env.DATABASE_URL) {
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

const pilotCA = process.env.HPP_STAGING_DB_CA;
if (!pilotCA) throw new Error('HPP pilot CA is required.');
const stageSsl = pilotCA ? { ca: pilotCA, rejectUnauthorized: true } : undefined;
let poolUrl = process.env.DATABASE_URL;
if (stageSsl) {
  const url = new URL(poolUrl);
  if (process.env.VERCEL_ENV !== 'preview' ||
      !/^aws-[0-9]+-ap-southeast-1\.pooler\.supabase\.com$/.test(url.hostname) ||
      url.username !== 'sig_hpp_preview_runtime.hrphqahroytajufkfkxg' ||
      process.env.HPP_AGENT_SAP_PUBLISH_ENABLED !== 'false') {
    throw new Error('Refusing to start: HPP pilot must use its isolated staging database and keep publishing disabled.');
  }
  url.searchParams.delete('sslmode');
  poolUrl = url.toString();
}

const pool = new Pool({
  connectionString: poolUrl,
  ...(stageSsl ? { ssl: stageSsl } : {}),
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
