// All settings come from environment variables, with defaults that work locally.

function positiveNumber(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  // Stop at start-up: a typo in a setting should not become a strange bug later.
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

export const config = {
  port: positiveNumber("PORT", 3000),
  databaseUrl:
    process.env.DATABASE_URL ?? "postgres://jobs:local_dev_only@localhost:5433/jobsearch",
  seedJobs: positiveNumber("SEED_JOBS", 50_000),
  rateLimit: {
    capacity: positiveNumber("RATE_LIMIT_CAPACITY", 20),
    refillPerSecond: positiveNumber("RATE_LIMIT_REFILL_PER_SECOND", 1),
  },
};
