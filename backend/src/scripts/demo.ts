// The failure demo as one command. It only uses HTTP, like any other client.
// It stops with an error if the result is not what we claim, so CI can run it too.

const API = process.env.API_URL ?? "http://localhost:3000";
const APPLICANT = { name: "Demo Student", email: "demo.student@example.com" }; // simulated

const countStatus = (responses: Response[], status: number) =>
  responses.filter((response) => response.status === status).length;

const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

function check(ok: boolean, message: string): void {
  console.log(`${ok ? "OK  " : "FAIL"} ${message}\n`);
  if (!ok) process.exitCode = 1;
}

/** Earlier requests may have used tokens. Wait until enough are back for the next step. */
async function waitForTokens(needed: number): Promise<void> {
  const response = await fetch(`${API}/v1/jobs?limit=1`);
  const missing = needed - Number(response.headers.get("x-ratelimit-remaining"));
  if (missing <= 0) return;
  console.log(`(waiting for the rate limiter to refill ${missing} tokens)`);
  await sleep(1);
  await waitForTokens(needed);
}

async function applicationCount(jobId: number): Promise<number> {
  const job = (await (await fetch(`${API}/v1/jobs/${jobId}`)).json()) as { applicationCount: number };
  return job.applicationCount;
}

async function applyFiveTimesAtOnce(): Promise<void> {
  const page = (await (await fetch(`${API}/v1/jobs?limit=1`)).json()) as { data: { id: number }[] };
  const jobId = page.data[0]!.id;
  const before = await applicationCount(jobId);
  const key = crypto.randomUUID();
  console.log(`1) The same "apply" request, 5 times at once\n   POST /v1/jobs/${jobId}/applications\n   Idempotency-Key: ${key}\n`);

  const responses = await Promise.all(
    Array.from({ length: 5 }, () =>
      fetch(`${API}/v1/jobs/${jobId}/applications`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify(APPLICANT),
      }),
    ),
  );
  for (const [index, response] of responses.entries()) {
    const { id } = (await response.json()) as { id: number };
    const how = response.headers.get("idempotency-replayed") === "true" ? "replayed" : "CREATED";
    console.log(`   request ${index + 1}: ${response.status}  application #${id}  ${how}`);
  }
  const created = (await applicationCount(jobId)) - before;
  console.log(`\n   requests sent: 5   applications created: ${created}`);
  check(created === 1 && countStatus(responses, 201) === 5, "5 requests, only 1 application");
}

async function exceedTheRateLimit(): Promise<void> {
  const total = 30;
  console.log(`2) ${total} searches at once, to empty the token bucket\n`);
  const responses = await Promise.all(Array.from({ length: total }, () => fetch(`${API}/v1/jobs?limit=1`)));
  const refused = responses.find((response) => response.status === 429);
  console.log(`   200 OK: ${countStatus(responses, 200)}   429 Too Many Requests: ${countStatus(responses, 429)}`);
  if (!refused) return check(false, "expected some 429 responses");

  const wait = Number(refused.headers.get("retry-after"));
  console.log(`   Retry-After: ${wait}\n   ${await refused.text()}\n\n   waiting ${wait}s, as the header says...`);
  await sleep(wait);
  const retry = await fetch(`${API}/v1/jobs?limit=1`);
  console.log(`   retry: ${retry.status}`);
  check(retry.status === 200, "429 after the limit, 200 after the wait");
}

await waitForTokens(10);
await applyFiveTimesAtOnce();
await exceedTheRateLimit();
