import type { Pool } from "pg";
import { encodeCursor, type Cursor, type Sort } from "./cursor.ts";
import type { Job, JobSummary, NewJob } from "./schemas.ts";

export type Filters = {
  q?: string;
  location?: string;
  skills?: string;
  salaryMin?: number;
  remote?: boolean;
};
export type Position = { cursor?: Cursor; offset?: number };

const SUMMARY_COLUMNS = `id, title, company, location, remote, skills,
  salary_min AS "salaryMin", salary_max AS "salaryMax", posted_at AS "postedAt"`;

// Column names cannot be query parameters, so they come from this fixed list, never from the client.
const SORT_SQL: Record<Sort, { column: string; direction: "ASC" | "DESC"; next: "<" | ">" }> = {
  "-postedAt": { column: "posted_at", direction: "DESC", next: "<" },
  "-salaryMax": { column: "salary_max", direction: "DESC", next: "<" },
  salaryMax: { column: "salary_max", direction: "ASC", next: ">" },
};

/** Builds the SQL. User input only goes into `values`, so SQL injection is not possible. */
export function buildSearchQuery(filters: Filters, sort: Sort, limit: number, position: Position) {
  const values: unknown[] = [];
  const conditions: string[] = [];
  const param = (value: unknown) => `$${values.push(value)}`;

  if (filters.q) conditions.push(`search_text @@ websearch_to_tsquery('english', ${param(filters.q)})`);
  if (filters.location) conditions.push(`lower(location) = lower(${param(filters.location)})`);
  if (filters.skills) conditions.push(`skills @> ${param(cleanSkills(filters.skills.split(",")))}::text[]`);
  if (filters.salaryMin !== undefined) conditions.push(`salary_max >= ${param(filters.salaryMin)}`);
  if (filters.remote !== undefined) conditions.push(`remote = ${param(filters.remote)}`);

  const { column, direction, next } = SORT_SQL[sort];
  if (position.cursor) {
    // The heart of cursor pagination: "start right after the last job I saw".
    // The database jumps to this place in the index instead of counting rows.
    conditions.push(`(${column}, id) ${next} (${param(position.cursor.value)}, ${param(position.cursor.id)})`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const offset = position.offset === undefined ? "" : `OFFSET ${param(position.offset)}`;
  const text = `SELECT ${SUMMARY_COLUMNS} FROM jobs ${where}
    ORDER BY ${column} ${direction}, id ${direction} LIMIT ${param(limit)} ${offset}`;
  return { text, values };
}

export async function searchJobs(
  pool: Pool,
  filters: Filters,
  sort: Sort,
  limit: number,
  position: Position,
): Promise<{ jobs: JobSummary[]; nextCursor: string | null }> {
  // Ask for one extra job. If it exists, there is a next page, and we did not need a slow COUNT.
  const { rows } = await pool.query(buildSearchQuery(filters, sort, limit + 1, position));
  const jobs = rows.slice(0, limit).map((row) => toJob<JobSummary>(row));
  const last = jobs.at(-1);
  const hasMore = rows.length > limit;
  return { jobs, nextCursor: hasMore && last ? encodeCursor(cursorFor(last, sort)) : null };
}

export async function findJob(pool: Pool, id: number): Promise<Job | undefined> {
  const { rows } = await pool.query(
    `SELECT ${SUMMARY_COLUMNS}, description,
       (SELECT count(*)::int FROM applications WHERE job_id = jobs.id) AS "applicationCount"
     FROM jobs WHERE id = $1`,
    [id],
  );
  return rows[0] && toJob<Job>(rows[0]);
}

export async function createJob(pool: Pool, job: NewJob): Promise<Job> {
  const { rows } = await pool.query(
    `INSERT INTO jobs (title, company, location, remote, skills, salary_min, salary_max, description)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${SUMMARY_COLUMNS}, description, 0 AS "applicationCount"`,
    [job.title, job.company, job.location, job.remote, cleanSkills(job.skills), job.salaryMin, job.salaryMax, job.description],
  );
  return toJob<Job>(rows[0]);
}

function cursorFor(job: JobSummary, sort: Sort): Cursor {
  return { sort, value: sort === "-postedAt" ? job.postedAt : job.salaryMax, id: job.id };
}

/** Skills are stored in lower case, so "Node" and "node" are the same skill. */
function cleanSkills(skills: string[]): string[] {
  return skills.map((skill) => skill.trim().toLowerCase()).filter(Boolean);
}

/** PostgreSQL gives us a Date object, but the API and the cursor use ISO text. */
function toJob<T extends JobSummary>(row: Omit<T, "postedAt"> & { postedAt: Date }): T {
  return { ...row, postedAt: row.postedAt.toISOString() } as T;
}
