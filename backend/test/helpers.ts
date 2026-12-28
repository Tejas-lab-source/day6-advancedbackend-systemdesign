import pg from "pg";
import { buildApp } from "../src/app.ts";
import { config } from "../src/config.ts";
import { createPool, prepareDatabase } from "../src/database.ts";

/** Each test file gets its own empty database, so tests never touch the demo data. */
export async function createTestDatabase(name: string, jobCount: number): Promise<pg.Pool> {
  const admin = new pg.Client({ connectionString: config.databaseUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const url = new URL(config.databaseUrl);
  url.pathname = `/${name}`;
  const pool = createPool(url.toString());
  await prepareDatabase(pool, jobCount);
  return pool;
}

/** Starts a real server on a free port, so requests really arrive at the same time. */
export async function startServer(
  pool: pg.Pool,
  options: { capacity?: number; refillPerSecond?: number; lockTimeoutMs?: number } = {},
) {
  const { capacity = 10_000, refillPerSecond = 1, lockTimeoutMs } = options;
  const app = await buildApp({ pool, rateLimit: { capacity, refillPerSecond }, lockTimeoutMs });
  const url = await app.listen({ port: 0, host: "127.0.0.1" });
  return { app, url };
}

export function apply(url: string, jobId: number, key: string | undefined, body: object) {
  return fetch(`${url}/v1/jobs/${jobId}/applications`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key && { "Idempotency-Key": key }) },
    body: JSON.stringify(body),
  });
}
