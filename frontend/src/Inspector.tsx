import { databaseMs, type Exchange } from "./api.ts";
import { Status } from "./DemoPanel.tsx";

/** These headers carry the ideas of this project, so they are shown first and highlighted. */
const IMPORTANT_HEADERS = [
  "etag",
  "cache-control",
  "retry-after",
  "idempotency-replayed",
  "location",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
];

export function Inspector({ exchange }: { exchange: Exchange | undefined }) {
  if (!exchange) return <section className="card inspector">Send a request to see it here.</section>;

  const dbMs = databaseMs(exchange);
  const headers = Object.entries(exchange.responseHeaders);
  const important = headers.filter(([name]) => IMPORTANT_HEADERS.includes(name));
  const others = headers.filter(([name]) => !IMPORTANT_HEADERS.includes(name));

  return (
    <section className="card inspector">
      <h2>Last request</h2>
      <div className="facts">
        <span className="fact">
          <Status code={exchange.status} /> {exchange.statusText}
        </span>
        <span className="fact">
          <strong>{exchange.milliseconds.toFixed(0)} ms</strong> total
        </span>
        {dbMs !== undefined && (
          <span className="fact">
            <strong>{dbMs.toFixed(1)} ms</strong> database
          </span>
        )}
        <span className="fact">
          <strong>{new Blob([exchange.rawBody]).size.toLocaleString("en")} B</strong> body
        </span>
      </div>

      <h3>Request</h3>
      <pre>
        <b>
          {exchange.method} {decodeURIComponent(exchange.path)}
        </b>
        {"\n"}
        {Object.entries(exchange.requestHeaders).map(([name, value]) => `${name}: ${value}\n`)}
        {exchange.requestBody}
      </pre>

      <h3>Response headers</h3>
      <pre>
        {important.map(([name, value]) => (
          <mark key={name}>{`${name}: ${value}\n`}</mark>
        ))}
        {others.map(([name, value]) => `${name}: ${value}\n`)}
      </pre>

      <h3>Response body</h3>
      <pre className="body">
        {exchange.status === 304 ? "(empty: the copy we already have is still correct)" : pretty(exchange)}
      </pre>
    </section>
  );
}

function pretty(exchange: Exchange): string {
  return exchange.json === undefined ? exchange.rawBody : JSON.stringify(exchange.json, null, 2);
}
