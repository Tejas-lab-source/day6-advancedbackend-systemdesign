import { applicationId, wasReplayed, type DemoResult } from "./demos.ts";

export type DemoName = "same-key" | "different-keys" | "limit" | "deep";

type Props = {
  busy: boolean;
  jobId: number | undefined;
  result: DemoResult | undefined;
  onRun: (demo: DemoName) => void;
};

export function DemoPanel({ busy, jobId, result, onRun }: Props) {
  return (
    <section className="card demos">
      <h2>Demos {jobId && <small>on job #{jobId}</small>}</h2>
      <div className="demo-buttons">
        <button className="primary" disabled={busy || !jobId} onClick={() => onRun("same-key")}>
          Apply ×5, same key
        </button>
        <button disabled={busy || !jobId} onClick={() => onRun("different-keys")}>
          Apply ×5, different keys
        </button>
        <button className="primary" disabled={busy} onClick={() => onRun("limit")}>
          Send 30 requests
        </button>
        <button disabled={busy} onClick={() => onRun("deep")}>
          Deep page: offset vs cursor
        </button>
      </div>
      <div aria-live="polite">{result && <Result result={result} />}</div>
    </section>
  );
}

function Result({ result }: { result: DemoResult }) {
  if (result.kind === "apply") return <ApplyResult {...result} />;
  if (result.kind === "limit") return <LimitResult {...result} />;
  return <DeepResult {...result} />;
}

function BigNumber({ value, label, tone = "" }: { value: string | number; label: string; tone?: string }) {
  return (
    <div className={`big-number ${tone}`}>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function ApplyResult({ sameKey, exchanges, created }: Extract<DemoResult, { kind: "apply" }>) {
  return (
    <>
      <div className="numbers">
        <BigNumber value={exchanges.length} label="requests at once" />
        <BigNumber value={sameKey ? 1 : 5} label={sameKey ? "key, shared by all" : "different keys"} />
        <BigNumber value={created} label="created in database" tone={created === 1 ? "good" : "bad"} />
      </div>
      <ol className="responses">
        {exchanges.map((exchange, index) => (
          <li key={index}>
            <Status code={exchange.status} />
            <span>{applicationId(exchange) ? `application #${applicationId(exchange)}` : "no application"}</span>
            <span className={wasReplayed(exchange) ? "muted" : "good-text"}>
              {exchange.status !== 201 ? "refused" : wasReplayed(exchange) ? "saved answer" : "created"}
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}

function LimitResult({ exchanges, retryAfter, retryStatus }: Extract<DemoResult, { kind: "limit" }>) {
  const refused = exchanges.filter((exchange) => exchange.status === 429).length;
  return (
    <>
      <div className="numbers">
        <BigNumber value={exchanges.length - refused} label="allowed" tone="good" />
        <BigNumber value={refused} label="refused with 429" tone="bad" />
        <BigNumber value={`${retryAfter} s`} label="Retry-After" />
      </div>
      <div className="status-grid">
        {exchanges.map((exchange, index) => (
          <Status key={index} code={exchange.status} />
        ))}
      </div>
      <p className="note">
        {retryStatus ? (
          <>
            Waited {retryAfter} s, then tried again: <Status code={retryStatus} />
          </>
        ) : (
          `Waiting ${retryAfter} s, as the header says…`
        )}
      </p>
    </>
  );
}

function DeepResult({ skipped, offsetMs, cursorMs, sameJobs }: Extract<DemoResult, { kind: "deep" }>) {
  return (
    <>
      <div className="numbers">
        <BigNumber value={`${offsetMs.toFixed(1)} ms`} label="database, offset" tone="bad" />
        <BigNumber value={`${cursorMs.toFixed(1)} ms`} label="database, cursor" tone="good" />
      </div>
      <p className="note">
        Page after {skipped.toLocaleString("en")} jobs. Both returned{" "}
        {sameJobs ? "the same 20 jobs" : "different jobs (new jobs arrived in between)"}. One run each, on this machine.
      </p>
    </>
  );
}

export function Status({ code }: { code: number }) {
  return <span className={`status status-${Math.floor(code / 100)}`}>{code}</span>;
}
