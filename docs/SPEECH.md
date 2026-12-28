# Speech

**Word count: 229 words** (full version), 83 words (30-second version)

## Full version, about 1.5 minutes

You click Apply on a job. The page hangs. So you click again. Did you apply twice?

This happens a lot. The server can finish the work, but the answer gets lost on the way back.

Think of a food counter. You get a token number. If you show the same token twice, they don't cook twice. They say, this order is done. In an API, that token is called an idempotency key.

So I built a job search API with Node.js and PostgreSQL. It has fifty thousand simulated jobs. For deep pages, it uses a cursor. That is like a bookmark. The database jumps to the right place. It doesn't count from the start.

Now let me break it. I send the same apply request five times at once, with one key. All five get a success answer. But only one application is created. A unique key in the database makes sure of that.

Next, I send thirty requests at once. Some pass. The rest get 429, too many requests. The server tells me how long to wait. I wait, try again, and it works.

With many servers, apply is still safe, because they share one database. But my rate limit lives in memory. It would have to move to something like Redis.

What I learned: networks fail. So a good API makes it safe to try again.

## 30-second version

You click Apply on a job. The page hangs, so you click again. Did you apply twice?

In my job search API, you didn't. Every apply request carries a key. I send the same request five times at once. All five get an answer, but only one application is created.

If I send too many requests, I get 429, and the server tells me how long to wait.

What I learned: networks fail. So a good API makes it safe to try again.
