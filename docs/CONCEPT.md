# REST API, explained from zero

## 1. The problem

You click **Apply** on a job website. The page hangs. You click again.
Did you apply twice?

You cannot know. Maybe your request never arrived. Or maybe the server saved your application,
and only the answer got lost on the way back. From your side, both look the same.

A job website has more problems like this:

- There are 50,000 jobs. You cannot send them all at once.
- Many people load the same job again and again, although it did not change.
- One broken program can send thousands of requests and slow down everybody else.

A well designed API has a clear answer for each of these.

> **API** (Application Programming Interface): a set of rules for how one program asks another for something.
> **Client**: the program that asks, for example your browser. **Server**: the program that answers.
> **Request** and **response**: the question and the answer.

## 2. The simple idea

1. Everything has an address. A job is `/v1/jobs/42`.
2. You use a small set of standard verbs on these addresses, like GET (read) and POST (create).
3. Every request carries everything the server needs. The server does not have to remember you.
4. The answer uses standard codes and headers, so every client understands it.

This style is called **REST** (Representational State Transfer). It is a set of design rules, not a
library. It works on top of **HTTP**, the language that browsers and servers already speak.

## 3. How it works, step by step

### Resources and methods

A **resource** is a thing with an address: a job, a list of jobs, an application. The address
is a noun, and the **method** is the verb. So we write `POST /v1/jobs`, not `/createJob`.

| Method | Meaning | Safe? | Idempotent? |
|---|---|---|---|
| GET | Read | yes | yes |
| POST | Create, or start an action | no | no |
| PUT | Replace the whole thing | no | yes |
| PATCH | Change a part | no | not guaranteed |
| DELETE | Remove | no | yes |

**Safe** means the client does not ask for any change. **Idempotent** means that doing it
twice has the same effect on the server as doing it once. Our project uses GET and POST.

### Statelessness

**Stateless** means the server keeps no memory of the conversation between two requests.
Our "next page" request brings its own bookmark (the cursor), so the server never has to
remember which page you are on.

This makes **horizontal scaling** easy. Horizontal scaling means adding more servers, instead of
buying one bigger server. If no server remembers you, any server can answer you. A **load
balancer** (a program that shares the requests among the servers) can send you anywhere.
If one server dies, another one takes the next request.

The data itself is still stored, of course. It is in the database, which all servers share.

### Status codes

The **status code** is a number that tells the client what happened. The first digit is the group:
2 = success, 3 = look elsewhere or use your copy, 4 = the client must change something, 5 = the server failed.

| Code | Meaning | When we send it |
|---|---|---|
| 200 | OK | A search or one job |
| 201 | Created | New job or new application |
| 304 | Not Modified | Your saved copy is still correct |
| 400 | Bad Request | Wrong filter, broken cursor, missing key |
| 404 | Not Found | This job does not exist |
| 409 | Conflict | The first request with this key is still running |
| 422 | Unprocessable Content | This key was already used for a different request |
| 429 | Too Many Requests | The rate limit was reached |
| 500 | Internal Server Error | A bug on our side |
| 503 | Service Unavailable | The database cannot be reached |

### Idempotency: safe retries

POST is not idempotent. So the client adds a header, `Idempotency-Key`, with a random id.
(A **header** is an extra line of information in a request or response.) A retry sends the
**same** key. The server keeps the key together with its answer. When the key comes back, the server
sends the saved answer and does not do the work again.

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant D as PostgreSQL
  C->>A: POST apply (key K)
  A->>D: BEGIN, INSERT key K
  D-->>A: inserted, you are first
  C->>A: POST apply again (key K)
  A->>D: BEGIN, INSERT key K
  Note over D: key K is taken by an open<br/>transaction, so this one waits
  A->>D: INSERT application, save answer, COMMIT
  A-->>C: 201 application 1 (replayed: false)
  D-->>A: key K already exists, nothing inserted
  A->>D: read the saved answer
  A-->>C: 201 application 1 (replayed: true)
```

A **transaction** is a group of database steps that are all saved, or not saved at all.
**COMMIT** means "save it all". **ROLLBACK** means "forget it all".

### Pagination: offset and cursor

**Pagination** means sending a long list in small pages.

- **Offset** says: "skip 49,000 jobs and give me the next 20". The database must first produce
  all 49,000 jobs and then throw them away. Deeper pages are slower.
- **Cursor** says: "give me 20 jobs after this one". It is a bookmark. The database jumps to that place.

Offset has a second problem. If somebody posts a new job while you read page 1, everything moves
down by one. Page 2 then repeats the last job of page 1. A cursor does not have this problem,
because it points to a job and not to a position.

The bookmark needs two values: the sort value (the time) and the id. Two jobs can have the same
time, and the id decides which comes first. Without this **tie-breaker**, jobs would get lost.

### Database indexes

An **index** is a sorted helper list next to the table, like the index at the end of a book.
Without it, the database reads the whole table to find something. With it, it goes almost straight there.
The normal type in PostgreSQL is a **B-tree**, a sorted tree where each step rules out most of the data.

Cursor pagination is only fast **together with** an index in the same order as the sorting.
Indexes are not free: they need space, and every INSERT must update them too.

### HTTP caching with ETag

An **ETag** is a fingerprint of a response. The client keeps the response and its ETag. Next time it
asks: "I have version `abc`. Is it still correct?" (header `If-None-Match: "abc"`). If nothing
changed, the server answers `304` with an empty body, and the client uses its own copy.

We also send `Cache-Control: no-cache`. The name is confusing. It means "you may store this, but
ask me before you use it". The one that means "do not store" is `no-store`.

### Rate limiting

A **rate limit** is a maximum number of requests per client. We use a **token bucket**:

- Each client has a bucket with 20 tokens. Each request takes one.
- One token comes back every second, up to 20.
- If the bucket is empty, the answer is `429`. The header `Retry-After: 1` says how many seconds to wait.

The bucket allows a short burst, which is normal for real people, but not a constant flood.

### Versioning

Other programs depend on your API. If you rename a field, they break. So our addresses start with `/v1`.
Adding a new optional field is fine inside v1. Removing or renaming a field needs `/v2`,
and v1 must keep running until the clients have moved.

## 4. How our code does it

### Safe apply: `backend/src/applicationsRepository.ts`

The wrong way is **check-then-insert**: ask "does the key exist?", then insert. Two requests can
both hear "no", and then both insert. This is a **race condition**: the result depends on who is
faster. So we insert first and let the database decide. The `key` column is the PRIMARY KEY, so
PostgreSQL itself guarantees that it is unique.

```ts
const claim = await client.query(
  `INSERT INTO idempotency_keys (key, request_hash) VALUES ($1, $2)
   ON CONFLICT (key) DO NOTHING`,
  [key, requestHash],
);
```

`rowCount` is 1 for the first request and 0 for every copy. The first one creates the application
and saves the answer **in the same transaction**. We also save a **hash** (a fingerprint) of the
request, to notice when somebody uses an old key for a different request.

### Cursor: `backend/src/jobsRepository.ts` and `cursor.ts`

```ts
conditions.push(`(${column}, id) ${next} (${param(position.cursor.value)}, ${param(position.cursor.id)})`);
```

For "newest first" this becomes `(posted_at, id) < ($1, $2)`. The matching index is in `schema.sql`:

```sql
CREATE INDEX IF NOT EXISTS jobs_newest_idx ON jobs (posted_at DESC, id DESC);
```

We read 21 jobs for a page of 20. If job 21 exists, there is a next page. This way we do not need a slow COUNT.
The client gets the cursor as base64url text. That is packaging, not encryption, so we check it when it comes back.

A small trap: PostgreSQL normally stores microseconds, but JavaScript dates only have
milliseconds. A cursor that loses digits would skip or repeat jobs. That is why the column is `timestamptz(3)`.

### Proof from a real run

This is from [BENCHMARK.md](BENCHMARK.md): 50,000 jobs, on a 4-CPU cloud machine, median of 100 runs.

| Jobs skipped | OFFSET | Cursor |
|---:|---:|---:|
| 0 | 0.32 ms | 0.32 ms |
| 1000 | 0.57 ms | 0.33 ms |
| 10000 | 2.78 ms | 0.33 ms |
| 25000 | 6.47 ms | 0.33 ms |
| 49979 | 30.84 ms | 0.47 ms |

**EXPLAIN ANALYZE** is a PostgreSQL command. It runs a query and shows how the database did it.

- Offset, deep page: `Seq Scan` reads all 50,000 jobs, `Sort Method: external merge  Disk: 7144kB`
  sorts them on disk, and 49,979 are thrown away. Execution time: 37.268 ms.
- Cursor, same page: `Index Scan using jobs_newest_idx` reads 20 jobs. Execution time: 0.050 ms.

These two times are from one run inside the database. The table shows medians measured in Node.js,
with the way to the database and back, so the numbers are a little different.
On your laptop they will be different again. The growing gap is the point.

### ETag: `backend/src/etag.ts`

```ts
if (!etagMatches(request.headers["if-none-match"], etag)) return payload;
```

This runs just before a response is sent. The ETag is made from the body, so every change gives a
new ETag. A new application changes `applicationCount`, so the old ETag of that job stops matching.

### Rate limit: `backend/src/rateLimiter.ts`

```ts
const secondsPassed = (now - bucket.updatedAt) / 1000;
return Math.min(this.capacity, bucket.tokens + secondsPassed * this.refillPerSecond);
```

There is no timer that adds tokens. We calculate the refill when the next request arrives. The check
runs before everything else, so a refused request does no database work.

### Validation and docs: `backend/src/schemas.ts`

One schema per input checks the request, gives the TypeScript type, and fills the docs page at `/docs`.
Unknown fields are refused, so a typo like `?salry=1` gives a clear error.

## 5. What happens when things fail

| Failure | What our API does |
|---|---|
| The answer gets lost and the client retries | Same key, so the saved answer comes back. Nothing is created twice. |
| 5 copies arrive at once | One creates, four wait for a moment and get the saved answer. |
| The server crashes in the middle of "apply" | The transaction is rolled back. Key and application both disappear, so a retry works. |
| The first request hangs | A copy waits up to 3 seconds and then gets `409` with `Retry-After`. |
| The job does not exist | `404`, and the key is not used up. |
| Too many requests | `429` with `Retry-After`. |
| The database is down | `503` with `Retry-After`. When it is back, the API reconnects by itself. |
| A bug in our code | `500` with a `requestId`. The details are only in our log. |

A good client does not retry immediately in a loop. It waits longer after each failure
(**exponential backoff**) and adds a small random time (**jitter**), so that all clients do not come back together.

## 6. Many servers and many users

**What keeps working:** any server can answer any request, because the cursor and the ETag come with the
request. The apply is still safe, because all servers use the same unique constraint in the same
database. One of our tests sends 20 copies to two servers and finds one application.

**What must change:**

- **Rate limit.** Our buckets are in the memory of one server. With 5 servers a client could get up to
  5 times the limit. Move the buckets to **Redis** (a fast shared in-memory store) or do it in the API gateway.
- **Client identity.** Behind a load balancer, every request seems to come from the load balancer's IP
  address. Better: limit per logged-in user or API key.
- **Database reads.** Add **read replicas** (copies of the database for reading). They can be a little
  behind, so a new job may appear a moment later.
- **Caching.** Public job pages can be stored for a few seconds in a **CDN** (servers close to the
  users). Then many requests never reach us.
- **Search.** For very large data or smarter ranking, a search engine such as Elasticsearch or OpenSearch helps.
- **Connections.** Every server opens database connections, and PostgreSQL has a limit. A pooler such as PgBouncer helps.

## 7. When to use REST, and when not

**Use it** for public APIs, for create-read-update-delete work, and when you want simple tools and HTTP caching.

**Think twice** when screens need many different combinations of data, when internal services call each
other very often, or when the server must push live updates.

| | REST | GraphQL | gRPC | WebSocket |
|---|---|---|---|---|
| Idea | Resources and HTTP methods | Client asks for exact fields | Call a function on another server | One open connection, both sides talk |
| Data format | Usually JSON | JSON | Protobuf (binary, small) | Anything |
| HTTP caching | Easy with GET | Harder, queries are often POST | Not built in | No |
| In the browser | Yes | Yes | Needs a proxy layer (gRPC-Web) | Yes |
| Good for | Public APIs | Apps with many different screens | Fast internal services | Chat, live prices |
| Weak point | Can send too much or too little data | One query can be very expensive | Harder to read and test by hand | Connections are harder to scale |

And for pagination:

| | Offset | Cursor |
|---|---|---|
| Deep pages | Get slower | Stay fast, with the right index |
| Data changes while reading | Can repeat or skip items | Stable for new and deleted items |
| Jump to page 57 | Yes | No, only next |
| Good for | Small tables, admin pages | Large lists, endless scrolling, public APIs |

## 8. Common mistakes and wrong beliefs

- **"REST means JSON over HTTP."** No. REST is about resources, standard methods and statelessness.
  In its strict form it also asks for links inside the responses (called HATEOAS). Most APIs, ours too, skip that.
- **"Stateless means no database."** No. It means that the server keeps no conversation memory between requests.
- **"Idempotent means the same response every time."** No. It is about the effect on the server. A second DELETE
  may return 404 and is still idempotent.
- **"I check first, so there are no duplicates."** Two requests can check at the same moment. Only a unique constraint is safe.
- **"A new key for every retry."** Then every retry is a new request. Make one key per user action.
- **"Cursor pagination is fast by itself."** Without the index it still reads the whole table. See BENCHMARK.md.
- **"ETag saves database work."** Not in our design. The query still runs, and we save only the network transfer.
- **"200 with an error message inside is fine."** Then clients, caches and monitoring all think that it worked.
- **"Rate limiting stops DDoS attacks."** It helps against a few greedy clients. A big attack from many addresses must be stopped earlier, in the network.

## 9. Interview questions

**1. Why does statelessness help scaling?**
No server holds a user's session, so any server can take any request. You can add or remove servers behind a load balancer freely.

**2. How do you make a POST safe to retry?**
The client sends an idempotency key. The server stores the key with a unique constraint, in the same
transaction as the work, and returns the saved answer for repeats.

**3. Why not check if the key exists and then insert?**
It is a race condition. Two requests can both see "not there" and both continue. INSERT with a unique constraint is one atomic step (it cannot be split).

**4. What happens to the second request while the first is still running?**
In PostgreSQL its INSERT waits for the first transaction. After a commit it gets the saved answer. After a rollback it
does the work itself. We stop waiting after 3 seconds and send 409.

**5. Why is a large OFFSET slow?**
The database must produce all the skipped rows before it can drop them. A cursor with a matching index starts at the right place.

**6. What are the downsides of a cursor?**
You cannot jump to page 57, it only works with the sort order it was made for, and it needs a unique tie-breaker and an index.

**7. What is the difference between `no-cache` and `no-store`?**
`no-cache`: you may store it, but ask the server before you use it. `no-store`: do not store it at all.

**8. Why a token bucket and not a simple counter per minute?**
With a counter, a client can send a full limit at the end of one minute and again at the start of the
next. A token bucket allows a small burst but keeps the average speed steady.

## 10. Read this just before recording

1. REST: resources with addresses, and standard HTTP methods.
2. Stateless: every request brings all it needs, so any server can answer.
3. The problem: an answer gets lost, and the user clicks again.
4. An idempotency key makes a retry safe: same key, same answer, no second application.
5. A unique constraint in the database decides, not check-then-insert.
6. Key and application are saved in one transaction: both or nothing.
7. Offset counts from the start. A cursor is a bookmark, and with an index it stays fast.
8. ETag: "is my copy still correct?" 304 means yes, with an empty body.
9. Token bucket: 20 at once, then 1 per second. Empty means 429 and Retry-After.
10. With many servers: apply is still safe, but the rate limit must move to a shared store like Redis.
