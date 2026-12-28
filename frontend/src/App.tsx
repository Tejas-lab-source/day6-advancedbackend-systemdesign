import { useEffect, useRef, useState } from "react";
import { apply, errorMessage, isOk, send, type Application, type Exchange, type Job, type JobDetails, type JobPage } from "./api.ts";
import { DemoPanel, type DemoName } from "./DemoPanel.tsx";
import { applyFiveTimes, compareDeepPage, exceedRateLimit, wasReplayed, type DemoResult } from "./demos.ts";
import { Inspector } from "./Inspector.tsx";
import { JobList } from "./JobList.tsx";
import { SearchForm } from "./SearchForm.tsx";
import { ThemeButton } from "./ThemeButton.tsx";

const FIRST_QUERY = "sort=-postedAt";

export function App() {
  const [query, setQuery] = useState(FIRST_QUERY);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [details, setDetails] = useState<JobDetails>();
  const [exchange, setExchange] = useState<Exchange>();
  const [demoResult, setDemoResult] = useState<DemoResult>();
  const [applyMessage, setApplyMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // One key per job. Clicking "Apply" again sends the same key, like a real retry.
  const applyKeys = useRef(new Map<number, string>());

  /** Every action goes through here: one at a time, and errors are always shown. */
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      const isNetworkError = cause instanceof TypeError;
      setError(isNetworkError ? "The API is not reachable. Is it running?" : (cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Sends one request, shows it in the side panel, and stops on an error status. */
  async function request<T>(pending: Promise<Exchange>): Promise<{ result: T; exchange: Exchange }> {
    const finished = await pending;
    setExchange(finished);
    if (!isOk(finished)) throw new Error(errorMessage(finished));
    return { result: finished.json as T, exchange: finished };
  }

  const search = (newQuery: string) =>
    run(async () => {
      const { result } = await request<JobPage>(send("GET", `/v1/jobs?${newQuery}`));
      setQuery(newQuery);
      setJobs(result.data);
      setNextCursor(result.page.nextCursor);
      setDetails(undefined);
    });

  const loadMore = () =>
    run(async () => {
      const { result } = await request<JobPage>(send("GET", `/v1/jobs?${query}&cursor=${nextCursor}`));
      setJobs((old) => [...old, ...result.data]);
      setNextCursor(result.page.nextCursor);
    });

  const openJob = (jobId: number) =>
    run(async () => {
      const { result } = await request<JobDetails>(send("GET", `/v1/jobs/${jobId}`));
      setDetails(result);
      setApplyMessage("");
    });

  const applyOnce = (jobId: number) =>
    run(async () => {
      const key = applyKeys.current.get(jobId) ?? crypto.randomUUID();
      applyKeys.current.set(jobId, key);
      const { result, exchange } = await request<Application>(apply(jobId, key));
      setApplyMessage(
        wasReplayed(exchange) ? `Already applied: #${result.id}, nothing new created` : `Application #${result.id} created`,
      );
      await refreshDetails(jobId);
    });

  // Updates the number on the page without replacing the request in the side panel.
  async function refreshDetails(jobId: number) {
    const fresh = await send("GET", `/v1/jobs/${jobId}`);
    if (isOk(fresh)) setDetails(fresh.json as JobDetails);
  }

  const demoJobId = details?.id ?? jobs[0]?.id;

  const runDemo = (demo: DemoName) =>
    run(async () => {
      setDemoResult(undefined);
      const report = { onResult: setDemoResult, onExchange: setExchange };
      if (demo === "limit") return exceedRateLimit(report);
      if (demo === "deep") return compareDeepPage(report);
      await applyFiveTimes(demoJobId!, demo === "same-key", report);
      if (details) await refreshDetails(details.id);
    });

  useEffect(() => {
    void search(FIRST_QUERY);
  }, []);

  return (
    <>
      <header>
        <h1>Job Search API</h1>
        <span className="badge">Simulated data</span>
        <nav>
          <a href="/docs" target="_blank" rel="noreferrer">
            API docs
          </a>
          <ThemeButton />
        </nav>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <main>
        <div className="column">
          <SearchForm busy={busy} onSearch={search} />
          <JobList
            jobs={jobs}
            details={details}
            busy={busy}
            onOpen={openJob}
            onApply={applyOnce}
            applyMessage={applyMessage}
          />
          {nextCursor && (
            <button onClick={loadMore} disabled={busy}>
              Load next page (cursor)
            </button>
          )}
        </div>
        <div className="column side">
          <DemoPanel busy={busy} jobId={demoJobId} result={demoResult} onRun={runDemo} />
          <Inspector exchange={exchange} />
        </div>
      </main>
    </>
  );
}
