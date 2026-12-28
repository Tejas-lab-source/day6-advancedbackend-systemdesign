export type Job = {
  id: number;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  skills: string[];
  salaryMin: number;
  salaryMax: number;
  postedAt: string;
};
export type JobDetails = Job & { description: string; applicationCount: number };
export type JobPage = { data: Job[]; page: { limit: number; nextCursor: string | null } };
export type Application = { id: number; jobId: number; name: string; email: string; createdAt: string };

/** One request and its response, with everything the side panel shows. */
export type Exchange = {
  method: string;
  path: string;
  requestHeaders: Record<string, string>;
  requestBody: string | undefined;
  status: number;
  statusText: string;
  responseHeaders: Record<string, string>;
  /** Exactly what the server sent. Empty for 304. */
  rawBody: string;
  milliseconds: number;
  /** The JSON to use. For 304 this is our saved copy. */
  json: unknown;
};

// Our own small HTTP cache: address -> last ETag and body. Browsers do this
// silently, but then the page never sees the 304. Here we want to show it.
const savedResponses = new Map<string, { etag: string; body: string }>();
const MAX_SAVED = 50;

export async function send(
  method: "GET" | "POST",
  path: string,
  options: { headers?: Record<string, string>; body?: object; skipCache?: boolean } = {},
): Promise<Exchange> {
  const requestHeaders = { ...options.headers };
  const requestBody = options.body && JSON.stringify(options.body);
  if (requestBody) requestHeaders["Content-Type"] = "application/json";

  const saved = method === "GET" && !options.skipCache ? savedResponses.get(path) : undefined;
  if (saved) requestHeaders["If-None-Match"] = saved.etag;

  const start = performance.now();
  // "no-store" switches the browser's own cache off, so it cannot hide our 304.
  const response = await fetch(path, { method, headers: requestHeaders, body: requestBody, cache: "no-store" });
  const rawBody = await response.text();
  const milliseconds = performance.now() - start;

  const etag = response.headers.get("etag");
  if (method === "GET" && response.status === 200 && etag) {
    savedResponses.set(path, { etag, body: rawBody });
    if (savedResponses.size > MAX_SAVED) savedResponses.delete(savedResponses.keys().next().value!);
  }

  return {
    method,
    path,
    requestHeaders,
    requestBody,
    status: response.status,
    statusText: response.statusText,
    responseHeaders: Object.fromEntries(response.headers),
    rawBody,
    milliseconds,
    json: parseJson(response.status === 304 && saved ? saved.body : rawBody),
  };
}

/** A proxy in front of the API could answer with HTML, so this must not crash. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export const isOk = (exchange: Exchange) => exchange.status < 400;

/** Reads "db;dur=1.23" from the Server-Timing header. */
export function databaseMs(exchange: Exchange): number | undefined {
  const match = /db;dur=([\d.]+)/.exec(exchange.responseHeaders["server-timing"] ?? "");
  return match ? Number(match[1]) : undefined;
}

/** Turns an error response into one readable sentence. */
export function errorMessage(exchange: Exchange): string {
  const problem = exchange.json as { detail?: string; errors?: { field: string; message: string }[] } | undefined;
  const fields = problem?.errors?.map((error) => `${error.field} ${error.message}`).join(", ");
  const wait = exchange.responseHeaders["retry-after"];
  return [
    `${exchange.status}: ${problem?.detail ?? exchange.statusText}`,
    fields && `(${fields})`,
    wait && `Try again in ${wait} s.`,
  ]
    .filter(Boolean)
    .join(" ");
}

export const APPLICANT = { name: "Demo Student", email: "demo.student@example.com" }; // simulated

export function apply(jobId: number, idempotencyKey: string): Promise<Exchange> {
  return send("POST", `/v1/jobs/${jobId}/applications`, {
    headers: { "Idempotency-Key": idempotencyKey },
    body: APPLICANT,
  });
}
