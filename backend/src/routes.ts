import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import type { Pool } from "pg";
import { applyOnce } from "./applicationsRepository.ts";
import { decodeCursor } from "./cursor.ts";
import { ApiError } from "./errors.ts";
import { createJob, findJob, searchJobs } from "./jobsRepository.ts";
import * as schemas from "./schemas.ts";
import { DEFAULT_LIMIT, DEFAULT_SORT } from "./schemas.ts";

/** All routes here get the prefix /v1 (see app.ts). */
export function jobRoutes(pool: Pool, lockTimeoutMs: number): FastifyPluginAsyncTypebox {
  return async (app) => {
    app.get(
      "/jobs",
      {
        schema: {
          tags: ["jobs"],
          summary: "Search jobs (cursor pagination)",
          querystring: schemas.SearchQuery,
          response: { 200: schemas.JobPage, ...schemas.errorResponses({ 400: "Invalid filter or cursor" }) },
        },
      },
      async (request, reply) => {
        const { cursor: cursorText, sort = DEFAULT_SORT, limit = DEFAULT_LIMIT, ...filters } = request.query;
        const cursor = cursorText ? decodeCursor(cursorText, sort) : undefined;
        const { jobs, nextCursor } = await timed(reply, () =>
          searchJobs(pool, filters, sort, limit, { cursor }),
        );
        return { data: jobs, page: { limit, nextCursor } };
      },
    );

    app.get(
      "/jobs-by-offset",
      {
        schema: {
          tags: ["comparison only"],
          summary: "The same search with OFFSET, kept only to compare the speed",
          querystring: schemas.OffsetQuery,
          response: { 200: schemas.JobPage, ...schemas.errorResponses({ 400: "Invalid filter" }) },
        },
      },
      async (request, reply) => {
        const { offset = 0, sort = DEFAULT_SORT, limit = DEFAULT_LIMIT, ...filters } = request.query;
        const { jobs, nextCursor } = await timed(reply, () =>
          searchJobs(pool, filters, sort, limit, { offset }),
        );
        return { data: jobs, page: { limit, nextCursor } };
      },
    );

    app.get(
      "/jobs/:jobId",
      {
        schema: {
          tags: ["jobs"],
          summary: "Get one job",
          params: schemas.JobParams,
          response: { 200: schemas.Job, ...schemas.errorResponses({ 400: "Invalid id", 404: "No such job" }) },
        },
      },
      async (request, reply) => {
        const { jobId } = request.params;
        const job = await timed(reply, () => findJob(pool, jobId));
        if (!job) throw new ApiError(404, "job_not_found", `Job ${jobId} does not exist.`);
        return job;
      },
    );

    app.post(
      "/jobs",
      {
        schema: {
          tags: ["jobs"],
          summary: "Create a job",
          body: schemas.NewJob,
          response: { 201: schemas.Job, ...schemas.errorResponses({ 400: "Invalid job" }) },
        },
      },
      async (request, reply) => {
        if (request.body.salaryMin > request.body.salaryMax) {
          throw new ApiError(400, "validation_failed", "The body is not valid.", {
            fieldErrors: [{ field: "salaryMin", message: "must not be higher than salaryMax" }],
          });
        }
        const job = await timed(reply, () => createJob(pool, request.body));
        return reply.code(201).header("Location", `/v1/jobs/${job.id}`).send(job);
      },
    );

    app.post(
      "/jobs/:jobId/applications",
      {
        schema: {
          tags: ["applications"],
          summary: "Apply to a job (safe to retry with the same Idempotency-Key)",
          params: schemas.JobParams,
          headers: schemas.ApplyHeaders,
          body: schemas.NewApplication,
          response: {
            201: schemas.Application,
            ...schemas.errorResponses({
              400: "Invalid body, or Idempotency-Key is missing",
              404: "No such job",
              409: "The first request with this key is still running",
              422: "This key was already used for a different request",
            }),
          },
        },
      },
      async (request, reply) => {
        const { application, replayed } = await timed(reply, () =>
          applyOnce(pool, {
            key: request.headers["idempotency-key"],
            jobId: request.params.jobId,
            applicant: request.body,
            lockTimeoutMs,
          }),
        );
        // A replay gets the same 201 and body. This header only makes it visible for us.
        return reply.code(201).header("Idempotency-Replayed", String(replayed)).send(application);
      },
    );
  };
}

/** Measures the database work and reports it in the standard Server-Timing header. */
async function timed<T>(reply: FastifyReply, work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await work();
  } finally {
    reply.header("Server-Timing", `db;dur=${(performance.now() - start).toFixed(2)}`);
  }
}
