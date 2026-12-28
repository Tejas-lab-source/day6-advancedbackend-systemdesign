import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { inTransaction } from "./database.ts";
import { ApiError } from "./errors.ts";
import { log } from "./logger.ts";
import type { Application, NewApplication } from "./schemas.ts";

const POSTGRES_LOCK_TIMEOUT = "55P03";

/**
 * Creates one application, even if the same request arrives many times at once.
 *
 * We do NOT ask "does this key exist?" and then insert. Two requests could both
 * hear "no" and both insert. We insert first and let the PRIMARY KEY decide.
 */
export async function applyOnce(
  pool: Pool,
  options: { key: string; jobId: number; applicant: NewApplication; lockTimeoutMs: number },
): Promise<{ application: Application; replayed: boolean }> {
  const { key, jobId, applicant, lockTimeoutMs } = options;
  const requestHash = hashRequest(jobId, applicant);

  try {
    return await inTransaction(pool, async (client) => {
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${lockTimeoutMs}ms`]);

      // Step 1: try to claim the key. If another request is using this key right now,
      // PostgreSQL makes us wait here until that request commits or rolls back.
      const claim = await client.query(
        `INSERT INTO idempotency_keys (key, request_hash) VALUES ($1, $2)
         ON CONFLICT (key) DO NOTHING`,
        [key, requestHash],
      );

      // Step 2a: the key was already used. Send back the saved answer.
      if (claim.rowCount === 0) {
        const { rows } = await client.query(
          "SELECT request_hash, response FROM idempotency_keys WHERE key = $1",
          [key],
        );
        if (rows[0]?.request_hash !== requestHash) {
          throw new ApiError(
            422,
            "idempotency_key_reused",
            "This Idempotency-Key was already used for a different request. Use a new key.",
          );
        }
        log("APPLY", `key=${shortKey(key)} already used -> replay application #${rows[0].response.id}`);
        return { application: rows[0].response, replayed: true };
      }

      // Step 2b: we are first. Create the application and save the answer in the
      // same transaction. If anything fails, both disappear and a retry is safe.
      const application = await insertApplication(client, jobId, applicant);
      await client.query("UPDATE idempotency_keys SET response = $2 WHERE key = $1", [
        key,
        JSON.stringify(application),
      ]);
      log("APPLY", `key=${shortKey(key)} is new -> create application #${application.id}`);
      return { application, replayed: false };
    });
  } catch (error) {
    if ((error as { code?: string }).code === POSTGRES_LOCK_TIMEOUT) {
      throw new ApiError(
        409,
        "request_in_progress",
        "The first request with this Idempotency-Key is still running. Retry with the same key.",
        { retryAfterSeconds: 1 },
      );
    }
    throw error;
  }
}

async function insertApplication(
  client: { query: Pool["query"] },
  jobId: number,
  applicant: NewApplication,
): Promise<Application> {
  // INSERT ... SELECT inserts nothing if the job does not exist.
  const { rows } = await client.query(
    `INSERT INTO applications (job_id, applicant_name, applicant_email)
     SELECT id, $2, $3 FROM jobs WHERE id = $1
     RETURNING id, created_at`,
    [jobId, applicant.name, applicant.email],
  );
  if (!rows[0]) throw new ApiError(404, "job_not_found", `Job ${jobId} does not exist.`);
  return { id: rows[0].id, jobId, ...applicant, createdAt: rows[0].created_at.toISOString() };
}

/** Old keys are not needed forever. After 24 hours a retry is very unlikely. */
export async function deleteOldKeys(pool: Pool): Promise<void> {
  await pool.query("DELETE FROM idempotency_keys WHERE created_at < now() - interval '24 hours'");
}

/** Lets us notice when a client uses an old key for a different request. */
function hashRequest(jobId: number, applicant: NewApplication): string {
  return createHash("sha256")
    .update(JSON.stringify([jobId, applicant.name, applicant.email]))
    .digest("hex");
}

export function shortKey(key: string): string {
  return key.slice(0, 8);
}
