require('dotenv').config();
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import {tbStagingDatabase, usesTbStagingDatabase} from './cost-structure/agent/tb-staging-database';

const { Pool } = pg;

const toPositiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const useStaging = usesTbStagingDatabase(process.env);
const staging = useStaging ? tbStagingDatabase(process.env) : null;
const databaseUrl = useStaging ? staging?.connectionString : process.env.DATABASE_URL;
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
  ...(staging?.ca ? {ssl:{ca:staging.ca,rejectUnauthorized:true}} : {}),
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
