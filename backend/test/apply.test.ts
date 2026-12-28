import type { Pool } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { apply, createTestDatabase, startServer } from "./helpers.ts";

// The failure demo as a test: many copies of one "apply" request at the same time.

const APPLICANT = { name: "Test Student", email: "student@example.com" };
let pool: Pool;
let server: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
  pool = await createTestDatabase("jobsearch_test_apply", 20);
  server = await startServer(pool);
});
afterAll(async () => {
  await server.app.close();
  await pool.end();
});

async function countApplications(jobId: number): Promise<number> {
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM applications WHERE job_id = $1", [jobId]);
  return rows[0].n;
}

test("5 requests at once with one key create exactly one application", async () => {
  const key = crypto.randomUUID();
  const responses = await Promise.all(Array.from({ length: 5 }, () => apply(server.url, 1, key, APPLICANT)));
  const bodies = await Promise.all(responses.map((response) => response.json()));

  expect(responses.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
  expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
  expect(responses.filter((r) => r.headers.get("idempotency-replayed") === "false")).toHaveLength(1);
  expect(await countApplications(1)).toBe(1);
});

test("5 requests with 5 different keys create 5 applications, so the key does the work", async () => {
  await Promise.all(Array.from({ length: 5 }, () => apply(server.url, 2, crypto.randomUUID(), APPLICANT)));
  expect(await countApplications(2)).toBe(5);
});

test("the key is also safe when the copies reach two different API servers", async () => {
  const second = await startServer(pool);
  const key = crypto.randomUUID();
  const responses = await Promise.all(
    Array.from({ length: 20 }, (_, i) => apply(i % 2 ? server.url : second.url, 3, key, APPLICANT)),
  );
  await second.app.close();
  expect(responses.every((r) => r.status === 201)).toBe(true);
  expect(await countApplications(3)).toBe(1);
});

test("a retry while the first request is still running gets 409, not a second application", async () => {
  const impatient = await startServer(pool, { lockTimeoutMs: 200 });
  const key = crypto.randomUUID();
  // We play the slow first request: claim the key and do not commit yet.
  const slowRequest = await pool.connect();
  await slowRequest.query("BEGIN");
  await slowRequest.query("INSERT INTO idempotency_keys (key, request_hash) VALUES ($1, 'x')", [key]);

  const during = await apply(impatient.url, 4, key, APPLICANT);
  expect(during.status).toBe(409);
  expect(during.headers.get("retry-after")).toBe("1");
  expect((await during.json()).code).toBe("request_in_progress");

  // The first request crashes. Its claim disappears, so the retry can do the work.
  await slowRequest.query("ROLLBACK");
  slowRequest.release();
  expect((await apply(impatient.url, 4, key, APPLICANT)).status).toBe(201);
  expect(await countApplications(4)).toBe(1);
  await impatient.app.close();
});

test("the same key with a different body or job is refused with 422", async () => {
  const key = crypto.randomUUID();
  await apply(server.url, 5, key, APPLICANT);
  const otherBody = await apply(server.url, 5, key, { ...APPLICANT, name: "Somebody Else" });
  const otherJob = await apply(server.url, 6, key, APPLICANT);
  expect([otherBody.status, otherJob.status]).toEqual([422, 422]);
  expect(await countApplications(6)).toBe(0);
});

test("a failed request does not use up its key", async () => {
  const key = crypto.randomUUID();
  expect((await apply(server.url, 999_999, key, APPLICANT)).status).toBe(404);
  expect((await apply(server.url, 7, key, APPLICANT)).status).toBe(201);
});

test("a missing key is refused with 400", async () => {
  const response = await apply(server.url, 8, undefined, APPLICANT);
  expect(response.status).toBe(400);
  expect((await response.json()).errors).toEqual([
    { field: "idempotency-key", message: "must have required property 'idempotency-key'" },
  ]);
});
