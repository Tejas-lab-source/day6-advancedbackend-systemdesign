# Job Search API

**Day 06 of "21 Days of Advanced Backend & System Design". Topic: REST API.**

A job search API with filters, cursor pagination, caching with ETag, a rate limit, and an
"apply" request that is safe to send again. A small website shows every request and response.

All jobs, companies and applicants are **simulated**. Company names start with "Fake".

<!-- ADD YOUR SCREENSHOTS AND VIDEO HERE
Put the pictures in docs/images/ and remove the comment marks:

![Same request 5 times, one application](docs/images/apply-demo.png)
![Rate limit with 429](docs/images/rate-limit-demo.png)

**Video:** paste your LinkedIn link here
-->

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>search page + request panel"] -->|HTTP and JSON| R
  subgraph app["app container (Node.js, Fastify)"]
    R["Rate limiter<br/>token bucket in memory"] --> V["Input validation"]
    V --> H["Routes"]
    H --> E["ETag check<br/>200 or 304"]
  end
  H -->|SQL| D[("PostgreSQL<br/>jobs, applications,<br/>idempotency_keys")]
```

## Run it

You need only [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows, macOS)
or Docker Engine with the Compose plugin (Linux). The command is the same everywhere.
On Windows, use PowerShell and start Docker Desktop first.

```bash
docker compose up --build
```

The first start downloads images and creates 50,000 simulated jobs. When you see
`API listening on port 3000`, open:

| Address | What it is |
|---|---|
| http://localhost:3000 | Website |
| http://localhost:3000/docs | OpenAPI docs. You can create a job here with "Try it out". |
| http://localhost:3000/health | Health check |

Press `Ctrl+C` to stop. This command also deletes the database, for a fresh start:

```bash
docker compose down -v
```

You do not need an `.env` file. If a port is already used, copy `.env.example` to `.env` and change it.

## Try the failure demo

**On the website:** click **Apply ×5, same key**, then **Send 30 requests**.

**Or with one command**, in a second terminal while the app is running:

```bash
docker compose exec app node src/scripts/demo.ts
```

Real output (the number of 200s depends on how many tokens are left in your bucket):

```text
   request 1: 201  application #1  CREATED
   request 2: 201  application #1  replayed
   request 3: 201  application #1  replayed
   request 4: 201  application #1  replayed
   request 5: 201  application #1  replayed

   requests sent: 5   applications created: 1
OK   5 requests, only 1 application

   200 OK: 11   429 Too Many Requests: 19
   Retry-After: 1
   ...
   retry: 200
OK   429 after the limit, 200 after the wait
```

**Apply ×5, different keys** is the opposite test: it creates 5 applications. It proves that the key does the work.

## Offset and cursor, measured

Median of 100 runs on 50,000 jobs. Details, `EXPLAIN ANALYZE` output and the command to
repeat it are in [docs/BENCHMARK.md](docs/BENCHMARK.md).

| Jobs skipped | OFFSET | Cursor |
|---:|---:|---:|
| 0 | 0.32 ms | 0.32 ms |
| 1000 | 0.57 ms | 0.33 ms |
| 10000 | 2.78 ms | 0.33 ms |
| 25000 | 6.47 ms | 0.33 ms |
| 49979 | 30.84 ms | 0.47 ms |

## Endpoints

| Method and path | What it does | Success |
|---|---|---|
| `GET /v1/jobs` | Search. Filters: `q`, `location`, `skills`, `salaryMin`, `remote`. Also `sort`, `limit`, `cursor`. | 200 or 304 |
| `GET /v1/jobs/{jobId}` | One job, with its number of applications | 200 or 304 |
| `POST /v1/jobs` | Create a job | 201 and `Location` |
| `POST /v1/jobs/{jobId}/applications` | Apply. Needs an `Idempotency-Key` header. | 201 |
| `GET /v1/jobs-by-offset` | The same search with `offset`. **Only for comparison.** | 200 or 304 |

Every error has the same format (RFC 9457, `application/problem+json`):

```json
{
  "type": "about:blank",
  "title": "Bad Request",
  "status": 400,
  "detail": "The querystring is not valid.",
  "code": "validation_failed",
  "requestId": "e77e7912",
  "errors": [{ "field": "limit", "message": "must be <= 100" }]
}
```

## Tests

```bash
docker compose run --rm --build test
```

This checks the types and runs 39 tests against a real PostgreSQL. The tests use their own
databases, so they do not touch your demo data. GitHub Actions runs the same tests, and also
starts the app with Docker Compose and runs the failure demo.

## Develop without rebuilding Docker

You need Node.js 22.18 or newer (26 is what Docker uses). Run each command from the main folder.

```bash
npm ci
```

```bash
docker compose up -d --wait db
```

Then start these two in separate terminals and open http://localhost:5173.
Stop the `app` container first if it is running, because both use port 3000.

```bash
npm run dev:api
```

```bash
npm run dev:web
```

## Folder structure

```text
backend/
  src/
    server.ts                  Starts everything, stops cleanly
    app.ts                     Puts rate limit, ETag, docs and routes together
    routes.ts                  The HTTP side: one block per endpoint
    schemas.ts                 Input rules, types and OpenAPI docs in one place
    jobsRepository.ts          SQL for jobs: filters, cursor and offset
    applicationsRepository.ts  The safe "apply" with the idempotency key
    cursor.ts                  Makes and checks cursors
    etag.ts                    Makes ETags and decides 200 or 304
    rateLimiter.ts             Token bucket
    errors.ts                  One error format for everything
    database.ts, schema.sql    Connection pool, transactions, tables and indexes
    seed.ts                    Simulated jobs
    config.ts, logger.ts       Settings and [REST] log lines
    scripts/                   demo.ts and benchmark.ts
  test/                        unit, apply (concurrent) and jobs tests
frontend/src/
  App.tsx                      Page state and actions
  api.ts                       Sends requests, records them, keeps ETags
  demos.ts                     The demo buttons: real requests
  DemoPanel.tsx, Inspector.tsx, JobList.tsx, SearchForm.tsx, ThemeButton.tsx
docs/                          CONCEPT, BENCHMARK, SPEECH, DEMO, LINKEDIN_POST
```

## Known limits

- **No login.** Anyone can create jobs and apply. That is why the ports are only open on your own machine.
- **The rate limit is in the memory of one server** and counts per IP address. In Docker, all
  browsers on your laptop count as one client. Many servers need a shared store such as Redis.
- **The same person can apply twice with two different keys.** I left this open so the demo can
  show that the key does the work. A real site would also add a unique rule on job and email.
- **ETag saves network traffic, not database work.** The server still runs the query to compare.
- **Text search matches whole words** (and their forms, like "engineer" and "engineers"), not half words.
- Idempotency keys are deleted after about 24 hours. A retry after that counts as a new request.

Learn the topic in [docs/CONCEPT.md](docs/CONCEPT.md).
