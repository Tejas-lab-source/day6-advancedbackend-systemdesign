# Recording plan

## Before you record

1. Start Docker Desktop. Then start the project, and keep this terminal open for the logs:

   ```bash
   docker compose up --build
   ```

2. Wait for `API listening on port 3000`. Open http://localhost:3000 in a browser window of 1920×1080.
   Make the terminal text large.
3. Practise every click once. The first request after a start is slower than the others.
4. Reload the page to clear the results. Click the first job to open it. You should see **Applications in database**.
5. **Wait 20 seconds**, so the rate limiter bucket is full again.
6. Close other tabs and turn off notifications. Choose light or dark mode. Both are readable.

How to say it: **idempotency** = "eye-dem-POH-ten-see". **429** = "four twenty-nine".

## The recording

| Time | Click or show | Speech |
|---|---|---|
| 0:00–0:08 | The page with one job open. Mouse on **Apply once**. Do not click. | "You click Apply on a job..." |
| 0:08–0:28 | Stay on the page. | "This happens a lot..." and "Think of a food counter..." |
| 0:28–0:42 | Scroll the job list a little and scroll back up. | "So I built a job search API..." |
| 0:42–0:48 | Click **Deep page: offset vs cursor**. Point at the two times. | "That is like a bookmark. The database jumps to the right place." |
| 0:48–1:03 | Click **Apply ×5, same key**. Point at **5 requests**, then at **1 created**. Move the mouse over `idempotency-replayed: true`. | "Now let me break it..." |
| 1:03–1:16 | Click **Send 30 requests**. Point at the red 429 boxes, at **Retry-After**, and then at the green **200** after the wait. | "Next, I send thirty requests at once..." |
| 1:16–1:27 | Show the terminal with the `[REST]` lines. | "With many servers, apply is still safe..." |
| 1:27–1:33 | Back to the page. | "What I learned..." |

About the 30 requests: earlier clicks also use tokens, so you will see fewer than 20 green boxes.
That is correct behaviour. If you want about 20, wait 20 seconds before this click and cut the video.

## Extra scenes, if you have time

- **Apply ×5, different keys**: now 5 applications are created. So it is the key that does the work.
- **304**: click **Search** twice with the same filters. The second answer is `304` with `0 B` body.
- **One command** instead of the website, in a second terminal:

  ```bash
  docker compose exec app node src/scripts/demo.ts
  ```

- **Real query plans**:

  ```bash
  docker compose exec app node src/scripts/benchmark.ts
  ```

## If something goes wrong

| Problem | What to do |
|---|---|
| A demo shows a red `429` message | The bucket is empty. Wait 20 seconds and click again. |
| "The API is not reachable" | Look at the terminal. Start the project again with `docker compose up --build`. |
| Port 3000 or 5433 is already used | Copy `.env.example` to `.env`, change `APP_PORT` or `DB_PORT`, and start again. |
| The deep page times are close together | Click it again. Your laptop may be busy, or the first run was cold. |
| "This demo needs more than 49,020 jobs" | `SEED_JOBS` is too low. Set it to 50000 and make a fresh start (next row). |
| You want a fresh database | Run `docker compose down -v`, then start again. This deletes the simulated data. |
| You changed `POSTGRES_PASSWORD` and the login fails | The old database keeps its old password. Make a fresh start, as above. |
| You said a word wrong | Pause, say the whole paragraph again, and cut it later. |
