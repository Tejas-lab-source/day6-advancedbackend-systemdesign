import type { Pool } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createPool } from "../src/database.ts";
import { apply, createTestDatabase, startServer } from "./helpers.ts";

const JOB_COUNT = 300;
const NEW_JOB = {
  title: "Test Engineer", company: "Fake Test Company", location: "Pune", remote: true,
  skills: ["Node", " kafka "], salaryMin: 50_000, salaryMax: 60_000, description: "Simulated job for a test.",
};
let pool: Pool;
let server: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
  pool = await createTestDatabase("jobsearch_test_jobs", JOB_COUNT);
  // Give many jobs the same time and salary, to test the tie-breaker properly.
  await pool.query("UPDATE jobs SET posted_at = date_trunc('week', posted_at), salary_max = 200000 WHERE id % 2 = 0");
  server = await startServer(pool);
});
afterAll(async () => {
  await server.app.close();
  await pool.end();
});

const get = (path: string, headers: Record<string, string> = {}) => fetch(`${server.url}${path}`, { headers });
const getJson = async (path: string) => (await get(path)).json();
const post = (path: string, body: string) =>
  fetch(`${server.url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body });

test.each([
  ["-postedAt", "posted_at DESC, id DESC"],
  ["-salaryMax", "salary_max DESC, id DESC"],
  ["salaryMax", "salary_max ASC, id ASC"],
])("cursor pages with sort=%s return every job once, in the right order", async (sort, orderBy) => {
  const seen: number[] = [];
  let cursor: string | null = "";
  while (cursor !== null) {
    const page: any = await getJson(`/v1/jobs?limit=17&sort=${sort}${cursor && `&cursor=${cursor}`}`);
    seen.push(...page.data.map((job: any) => job.id));
    cursor = page.page.nextCursor;
  }
  const { rows } = await pool.query(`SELECT id FROM jobs ORDER BY ${orderBy}`);
  expect(seen).toEqual(rows.map((row) => row.id));
});

test("when a new job arrives between two pages, offset repeats a job and cursor does not", async () => {
  const offsetPage1 = await getJson("/v1/jobs-by-offset?limit=10&offset=0");
  const cursorPage1 = await getJson("/v1/jobs?limit=10");
  await post("/v1/jobs", JSON.stringify(NEW_JOB));
  const offsetPage2 = await getJson("/v1/jobs-by-offset?limit=10&offset=10");
  const cursorPage2 = await getJson(`/v1/jobs?limit=10&cursor=${cursorPage1.page.nextCursor}`);

  const repeated = (a: any, b: any) => b.data.filter((job: any) => a.data.some((old: any) => old.id === job.id));
  expect(repeated(offsetPage1, offsetPage2)).toHaveLength(1);
  expect(repeated(cursorPage1, cursorPage2)).toHaveLength(0);
});

test("all filters work together", async () => {
  await post("/v1/jobs", JSON.stringify(NEW_JOB));
  const { data } = await getJson("/v1/jobs?q=%22test+company%22&location=PUNE&skills=node,Kafka&salaryMin=60000&remote=true");
  expect(data.length).toBeGreaterThan(0);
  for (const job of data) {
    expect(job).toMatchObject({ location: "Pune", remote: true });
    expect(job.skills).toEqual(expect.arrayContaining(["node", "kafka"]));
    expect(job.salaryMax).toBeGreaterThanOrEqual(60_000);
  }
  expect((await getJson("/v1/jobs?q=%22test+company%22&salaryMin=60001&location=pune")).data).toEqual([]);
});

test("creating a job returns 201 and a Location that works", async () => {
  const response = await post("/v1/jobs", JSON.stringify(NEW_JOB));
  expect(response.status).toBe(201);
  const job = await response.json();
  expect(response.headers.get("location")).toBe(`/v1/jobs/${job.id}`);
  expect(await getJson(`/v1/jobs/${job.id}`)).toEqual(job);
});

test("ETag gives 304 while the job is the same, and 200 after it changes", async () => {
  const first = await get("/v1/jobs/1");
  const etag = first.headers.get("etag")!;
  const second = await get("/v1/jobs/1", { "If-None-Match": etag });
  expect(second.status).toBe(304);
  expect(second.headers.get("etag")).toBe(etag);
  expect(await second.text()).toBe("");

  await apply(server.url, 1, crypto.randomUUID(), { name: "Test Student", email: "student@example.com" });
  const third = await get("/v1/jobs/1", { "If-None-Match": etag });
  expect(third.status).toBe(200);
  expect((await third.json()).applicationCount).toBe(1);
});

test("an empty bucket gives 429 with Retry-After, and the wait is long enough", async () => {
  const limited = await startServer(pool, { capacity: 3, refillPerSecond: 1 });
  const responses = await Promise.all(Array.from({ length: 8 }, () => fetch(`${limited.url}/v1/jobs?limit=1`)));
  expect(responses.filter((r) => r.status === 200)).toHaveLength(3);
  const refused = responses.filter((r) => r.status === 429);
  expect(refused).toHaveLength(5);
  expect(refused[0]!.headers.get("retry-after")).toBe("1");
  expect(refused[0]!.headers.get("content-type")).toContain("application/problem+json");

  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect((await fetch(`${limited.url}/v1/jobs?limit=1`)).status).toBe(200);
  // The health check must keep working, or Docker would think that the API is broken.
  expect((await fetch(`${limited.url}/health`)).status).toBe(200);
  await limited.app.close();
});

test.each([
  ["unknown filter", "/v1/jobs?salry=1", 400, "validation_failed"],
  ["limit too big", "/v1/jobs?limit=101", 400, "validation_failed"],
  ["unknown sort", "/v1/jobs?sort=company", 400, "validation_failed"],
  ["zero byte", "/v1/jobs?q=%00", 400, "validation_failed"],
  ["broken cursor", "/v1/jobs?cursor=abc", 400, "invalid_cursor"],
  ["id is not a number", "/v1/jobs/abc", 400, "validation_failed"],
  ["job does not exist", "/v1/jobs/999999", 404, "job_not_found"],
  ["route does not exist", "/v1/nothing", 404, "route_not_found"],
])("errors have one format: %s", async (_name, path, status, code) => {
  const response = await get(path);
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toContain("application/problem+json");
  expect(await response.json()).toMatchObject({ status, code, detail: expect.any(String), requestId: expect.any(String) });
});

test("bad bodies are refused, with the wrong field named", async () => {
  expect((await post("/v1/jobs", "{broken")).status).toBe(400);
  const wrongSalary = await post("/v1/jobs", JSON.stringify({ ...NEW_JOB, salaryMin: 70_000 }));
  expect(wrongSalary.status).toBe(400);
  expect((await wrongSalary.json()).errors[0].field).toBe("salaryMin");
});

test("text that looks like SQL is only searched for, never run", async () => {
  const text = encodeURIComponent("'; DROP TABLE jobs; --");
  expect((await get(`/v1/jobs?q=${text}&location=${text}&skills=${text}`)).status).toBe(200);
  expect((await get("/v1/jobs/1")).status).toBe(200);
});

test("if the database is down the client gets 503, and the health check fails too", async () => {
  const deadPool = createPool("postgres://nobody:nothing@127.0.0.1:1/none");
  const broken = await startServer(deadPool);
  const response = await fetch(`${broken.url}/v1/jobs`);
  expect(response.status).toBe(503);
  expect((await response.json()).code).toBe("database_unavailable");
  expect((await fetch(`${broken.url}/health`)).status).toBe(503);
  await broken.app.close();
  await deadPool.end();
});
