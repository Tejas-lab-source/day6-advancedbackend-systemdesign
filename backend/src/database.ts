import { readFile } from "node:fs/promises";
import pg from "pg";
import { log } from "./logger.ts";
import { seedJobs } from "./seed.ts";

/** A pool keeps some connections open and shares them between requests. */
export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000 });
  // Without this listener, a database restart would crash the whole API process.
  pool.on("error", (error) => log("ERROR", `idle database connection lost: ${error.message}`));
  return pool;
}

/** Runs `work` in one transaction: either everything is saved, or nothing is. */
export async function inTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let brokenConnection = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    // If even ROLLBACK fails, the connection is dead and must not go back to the pool.
    await client.query("ROLLBACK").catch(() => (brokenConnection = true));
    throw error;
  } finally {
    client.release(brokenConnection);
  }
}

/** Creates the tables and, if there are no jobs yet, fills in simulated ones. */
export async function prepareDatabase(pool: pg.Pool, jobCount: number): Promise<void> {
  const schema = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
  const seeded = await inTransaction(pool, async (client) => {
    // If several API servers start together, this lock lets only one do the set-up.
    await client.query("SELECT pg_advisory_xact_lock(6)");
    await client.query(schema);
    const { rowCount } = await client.query("SELECT 1 FROM jobs LIMIT 1");
    if (rowCount || jobCount === 0) return false;
    log("SEED", `creating ${jobCount} simulated jobs...`);
    await seedJobs(client, jobCount);
    return true;
  });
  if (seeded) {
    // Gives PostgreSQL fresh statistics, so it picks good query plans from the start.
    await pool.query("VACUUM ANALYZE jobs");
    log("SEED", "done. All companies and jobs are simulated.");
  }
}
