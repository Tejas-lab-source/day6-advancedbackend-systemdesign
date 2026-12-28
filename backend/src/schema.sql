-- Runs on every start, so every statement must be safe to repeat.

CREATE TABLE IF NOT EXISTS jobs (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title       text NOT NULL,
  company     text NOT NULL,
  location    text NOT NULL,
  remote      boolean NOT NULL,
  skills      text[] NOT NULL,
  salary_min  integer NOT NULL,
  salary_max  integer NOT NULL,
  description text NOT NULL,
  -- (3) = milliseconds. JavaScript dates have no microseconds, and a cursor
  -- that loses microseconds would skip or repeat jobs.
  posted_at   timestamptz(3) NOT NULL DEFAULT now(),
  -- PostgreSQL keeps this column up to date. It is the text we search in.
  search_text tsvector GENERATED ALWAYS AS (
    to_tsvector('english', title || ' ' || company || ' ' || description)
  ) STORED,
  CHECK (salary_min >= 0 AND salary_min <= salary_max)
);

-- One index per sort order. "id" is the tie-breaker when two jobs share a value.
CREATE INDEX IF NOT EXISTS jobs_newest_idx ON jobs (posted_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS jobs_salary_idx ON jobs (salary_max DESC, id DESC);

-- Indexes for the filters. GIN is the index type for "contains" questions.
CREATE INDEX IF NOT EXISTS jobs_location_idx ON jobs (lower(location), posted_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS jobs_skills_idx ON jobs USING gin (skills);
CREATE INDEX IF NOT EXISTS jobs_search_idx ON jobs USING gin (search_text);

CREATE TABLE IF NOT EXISTS applications (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id          integer NOT NULL REFERENCES jobs (id),
  applicant_name  text NOT NULL,
  applicant_email text NOT NULL,
  created_at      timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS applications_job_idx ON applications (job_id);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  -- The PRIMARY KEY is the unique constraint that makes "apply" safe:
  -- PostgreSQL itself refuses a second row with the same key.
  key          text PRIMARY KEY,
  request_hash text NOT NULL,
  -- The saved answer. Filled in before the transaction commits.
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idempotency_keys_age_idx ON idempotency_keys (created_at);
