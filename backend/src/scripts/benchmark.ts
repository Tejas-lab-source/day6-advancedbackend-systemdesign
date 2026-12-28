// Compares OFFSET and cursor on the real table. Every number comes from this run.
// It uses the same SQL builder as the API, so we measure the real queries.

import { cpus } from "node:os";
import type { PoolClient } from "pg";
import { config } from "../config.ts";
import { decodeCursor } from "../cursor.ts";
import { createPool } from "../database.ts";
import { buildSearchQuery, searchJobs, type Position } from "../jobsRepository.ts";

const RUNS = 100;
const LIMIT = 20;
const SORT = "-postedAt";

const pool = createPool(config.databaseUrl);
const query = (position: Position) => buildSearchQuery({}, SORT, LIMIT, position);

async function measure(position: Position): Promise<number> {
  const start = performance.now();
  await pool.query(query(position));
  return performance.now() - start;
}

const median = (times: number[]) => times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)]!;

/** The cursor that starts at the same place as this offset. */
async function cursorAt(offset: number): Promise<Position> {
  if (offset === 0) return {};
  const { nextCursor } = await searchJobs(pool, {}, SORT, 1, { offset: offset - 1 });
  return { cursor: decodeCursor(nextCursor!, SORT) };
}

async function explain(client: Pick<PoolClient, "query">, position: Position): Promise<string> {
  const { text, values } = query(position);
  const { rows } = await client.query(`EXPLAIN (ANALYZE, BUFFERS) ${text}`, values);
  return rows.map((row) => row["QUERY PLAN"]).join("\n");
}

/** Drops the index inside a transaction, looks at the plan, then rolls back. Nothing really changes. */
async function explainWithoutIndex(position: Position): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DROP INDEX jobs_newest_idx");
    return await explain(client, position);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

const { rows } = await pool.query("SELECT count(*)::int AS jobs, current_setting('server_version') AS version FROM jobs");
const { jobs, version } = rows[0];
const deepest = jobs - LIMIT - 1;
console.log(`Machine: ${cpus()[0]?.model}, ${cpus().length} CPUs. PostgreSQL ${version}. Node.js ${process.version}.`);
console.log(`Table: ${jobs} simulated jobs. Page size ${LIMIT}. Median of ${RUNS} runs, warm cache.\n`);
console.log("| Jobs skipped | OFFSET | Cursor |\n|---:|---:|---:|");

for (const offset of [0, 1_000, 10_000, 25_000, deepest]) {
  const cursor = await cursorAt(offset);
  const offsetIds = (await pool.query(query({ offset }))).rows.map((row) => row.id);
  const cursorIds = (await pool.query(query(cursor))).rows.map((row) => row.id);
  if (String(offsetIds) !== String(cursorIds)) throw new Error("The two methods returned different jobs");

  const offsetTimes: number[] = [];
  const cursorTimes: number[] = [];
  // Take turns, so a busy moment on the machine hurts both methods equally.
  for (let run = 0; run < RUNS; run++) {
    offsetTimes.push(await measure({ offset }));
    cursorTimes.push(await measure(cursor));
  }
  console.log(`| ${offset} | ${median(offsetTimes).toFixed(2)} ms | ${median(cursorTimes).toFixed(2)} ms |`);
}

const deepCursor = await cursorAt(deepest);
console.log(`\n### OFFSET ${deepest}\n\n\`\`\`text\n${await explain(pool, { offset: deepest })}\n\`\`\``);
console.log(`\n### Cursor at the same place\n\n\`\`\`text\n${await explain(pool, deepCursor)}\n\`\`\``);
const middleCursor = await cursorAt(25_000);
console.log(`\n### Cursor in the middle, with the index\n\n\`\`\`text\n${await explain(pool, middleCursor)}\n\`\`\``);
console.log(`\n### Cursor in the middle, without the index\n\n\`\`\`text\n${await explainWithoutIndex(middleCursor)}\n\`\`\``);
await pool.end();
