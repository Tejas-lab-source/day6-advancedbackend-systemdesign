// The demos send real requests to the real API. Nothing here is faked or replayed.
import { apply, databaseMs, errorMessage, isOk, send, type Application, type Exchange, type JobDetails, type JobPage } from "./api.ts";

export type DemoResult =
  | { kind: "apply"; sameKey: boolean; exchanges: Exchange[]; created: number }
  | { kind: "limit"; exchanges: Exchange[]; retryAfter: number; retryStatus?: number }
  | { kind: "deep"; skipped: number; offsetMs: number; cursorMs: number; sameJobs: boolean };

type Report = {
  onResult: (result: DemoResult) => void;
  onExchange: (exchange: Exchange) => void;
};

const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** Stops a demo with a clear message when one of its steps fails. */
function mustBeOk(exchange: Exchange): Exchange {
  if (!isOk(exchange)) throw new Error(errorMessage(exchange));
  return exchange;
}

async function countApplications(jobId: number): Promise<number> {
  return (mustBeOk(await send("GET", `/v1/jobs/${jobId}`)).json as JobDetails).applicationCount;
}

export async function applyFiveTimes(jobId: number, sameKey: boolean, report: Report): Promise<void> {
  const before = await countApplications(jobId);
  const sharedKey = crypto.randomUUID();
  // Promise.all starts all five requests without waiting in between.
  const exchanges = await Promise.all(
    Array.from({ length: 5 }, () => apply(jobId, sameKey ? sharedKey : crypto.randomUUID())),
  );
  report.onExchange(exchanges.find(wasReplayed) ?? exchanges[0]!);
  // The count comes from the database, not from what the five responses say.
  const created = (await countApplications(jobId)) - before;
  report.onResult({ kind: "apply", sameKey, exchanges, created });
}

export const wasReplayed = (exchange: Exchange) => exchange.responseHeaders["idempotency-replayed"] === "true";
export const applicationId = (exchange: Exchange) => (exchange.json as Application | undefined)?.id;

export async function exceedRateLimit(report: Report): Promise<void> {
  const path = "/v1/jobs?limit=1";
  // skipCache: a 304 is correct too, but a plain 200 is easier to understand here.
  const ask = () => send("GET", path, { skipCache: true });
  const exchanges = await Promise.all(Array.from({ length: 30 }, ask));
  const refused = exchanges.find((exchange) => exchange.status === 429);
  if (!refused) throw new Error("No request was refused. Is the rate limit set higher than 30?");

  const retryAfter = Number(refused.responseHeaders["retry-after"]);
  report.onExchange(refused);
  report.onResult({ kind: "limit", exchanges, retryAfter });
  await sleep(retryAfter);
  const retry = await ask();
  report.onResult({ kind: "limit", exchanges, retryAfter, retryStatus: retry.status });
}

export async function compareDeepPage(report: Report): Promise<void> {
  const skipped = 49_000;
  const limit = 20;
  // First get the page before. It gives us the cursor, and it warms up the
  // database cache for OFFSET, so the comparison is fair.
  const previous = mustBeOk(await send("GET", `/v1/jobs-by-offset?limit=${limit}&offset=${skipped - limit}`));
  const { nextCursor } = (previous.json as JobPage).page;
  if (!nextCursor) throw new Error("This demo needs more than 49,020 jobs. Check SEED_JOBS.");

  const offset = mustBeOk(await send("GET", `/v1/jobs-by-offset?limit=${limit}&offset=${skipped}`));
  const cursor = mustBeOk(await send("GET", `/v1/jobs?limit=${limit}&cursor=${nextCursor}`));
  const ids = (exchange: Exchange) => (exchange.json as JobPage).data.map((job) => job.id).join();
  report.onExchange(cursor);
  report.onResult({
    kind: "deep",
    skipped,
    offsetMs: databaseMs(offset)!,
    cursorMs: databaseMs(cursor)!,
    sameJobs: ids(offset) === ids(cursor),
  });
}
