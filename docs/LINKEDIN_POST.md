🚀 Day 06/21 (Advanced Backend & System Design) — REST API → Job Search API

❓ Problem
You click Apply. The page hangs. You click again. Did you apply twice?

Client ── apply ──▶ Server ✅ saved
Client ◀── ✖ ───── answer lost
Client ── apply ──▶ Server ❓ saved again?

💡 The concept
1. Stateless: every request brings all it needs, so any server can answer it.
2. Safe retries: the client sends an Idempotency-Key. Same key = same answer, and no second application.
3. Cursor pagination: a bookmark instead of "skip 49,000 rows".
4. ETag: "is my copy still correct?" If yes, 304 and an empty body.
5. Rate limit: a token bucket. When it is empty, 429 and Retry-After.

📖 Definitions
Idempotent: doing it twice has the same effect as doing it once.
Cursor: the sort value and id of the last item you saw.
Race condition: the result depends on which request is faster.

🛠️ The Project
Node.js, TypeScript, PostgreSQL and React, with 50,000 simulated jobs.
• Same apply request 5 times at once → 1 application. A unique constraint decides, not "check, then insert".
• 30 requests at once → 429 after the limit, and 200 again after the wait.
• Deep page (median of 100 runs on a 4-CPU cloud machine): offset 30.84 ms, cursor 0.47 ms.

📜 Real logs
[REST] 20:38:31.741 APPLY    key=fd32f737 is new -> create application #1
[REST] 20:38:31.753 APPLY    key=fd32f737 already used -> replay application #1
[REST] 20:38:31.754 APPLY    key=fd32f737 already used -> replay application #1

What I learned: networks fail, so a good API makes it safe to try again.

💼 Open to Backend & Distributed Systems opportunities

Code -> https://github.com/Tejas-lab-source/day6-advancedbackend-systemdesign

#Backend #SystemDesign #RESTAPI #NodeJS #PostgreSQL #DistributedSystems
