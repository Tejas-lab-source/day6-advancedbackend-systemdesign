import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import Fastify from "fastify";
import type { Pool } from "pg";
import { shortKey } from "./applicationsRepository.ts";
import { ApiError, handleError, sendError } from "./errors.ts";
import { addEtag } from "./etag.ts";
import { log } from "./logger.ts";
import { TokenBucketLimiter } from "./rateLimiter.ts";
import { jobRoutes } from "./routes.ts";

export type AppOptions = {
  pool: Pool;
  rateLimit: { capacity: number; refillPerSecond: number };
  /** How long a duplicate "apply" waits for the first one before it gets 409. */
  lockTimeoutMs?: number;
};

const WEBSITE_FOLDER = fileURLToPath(new URL("../../frontend/dist", import.meta.url));

/** Builds the app but does not start it, so tests can create their own copies. */
export async function buildApp({ pool, rateLimit, lockTimeoutMs = 3000 }: AppOptions) {
  const app = Fastify({
    genReqId: () => randomUUID().slice(0, 8),
    bodyLimit: 32 * 1024,
    // allErrors: report every wrong field at once.
    // removeAdditional: false = refuse unknown fields instead of silently dropping them.
    ajv: { customOptions: { allErrors: true, removeAdditional: false } },
  }).withTypeProvider<TypeBoxTypeProvider>();

  app.setErrorHandler(handleError);
  app.setNotFoundHandler((request, reply) =>
    sendError(reply, request, new ApiError(404, "route_not_found", `No route for ${request.method} ${request.url}`)),
  );

  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: { title: "Job Search API", version: "1.0.0", description: "Day 06 of 21. All jobs are simulated." },
    },
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });

  app.get("/health", { schema: { tags: ["system"], summary: "Is the API and its database alive?" } }, async () => {
    await pool.query("SELECT 1");
    return { status: "ok" };
  });

  // Rate limit, ETag and request logs apply to /v1 only, not to the website or the health check.
  const limiter = new TokenBucketLimiter(rateLimit);
  const cleanup = setInterval(() => limiter.removeFullBuckets(), 60_000);
  cleanup.unref();
  app.addHook("onClose", async () => clearInterval(cleanup));

  await app.register(
    async (v1) => {
      // onRequest is the first step, so a refused request never costs database work.
      v1.addHook("onRequest", async (request, reply) => {
        const result = limiter.take(request.ip);
        reply
          .header("X-Request-Id", request.id)
          .header("X-RateLimit-Limit", limiter.capacity)
          .header("X-RateLimit-Remaining", result.remaining);
        if (!result.allowed) {
          log("LIMIT", `${request.method} ${request.url} -> 429, bucket of ${request.ip} is empty, retry after ${result.retryAfterSeconds}s`);
          throw new ApiError(429, "rate_limited", "Too many requests. Please slow down.", {
            retryAfterSeconds: result.retryAfterSeconds,
          });
        }
      });
      v1.addHook("onSend", addEtag);
      v1.addHook("onResponse", async (request, reply) => {
        if (reply.statusCode === 429) return; // Already logged above.
        const key = request.headers["idempotency-key"];
        const keyNote = typeof key === "string" ? ` key=${shortKey(key)}` : "";
        log(request.method, `${request.url} -> ${reply.statusCode} in ${reply.elapsedTime.toFixed(1)}ms${keyNote}`);
      });
      await v1.register(jobRoutes(pool, lockTimeoutMs));
    },
    { prefix: "/v1" },
  );

  // In Docker the API also serves the built website: one address and no CORS set-up.
  if (existsSync(WEBSITE_FOLDER)) await app.register(fastifyStatic, { root: WEBSITE_FOLDER });

  return app;
}
