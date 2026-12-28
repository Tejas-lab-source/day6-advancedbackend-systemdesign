import { STATUS_CODES } from "node:http";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { log } from "./logger.ts";

export type FieldError = { field: string; message: string };

/** Throw this anywhere in the code to send a clean error to the client. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: FieldError[] | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    status: number,
    code: string,
    detail: string,
    extra: { fieldErrors?: FieldError[]; retryAfterSeconds?: number } = {},
  ) {
    super(detail);
    this.status = status;
    this.code = code;
    this.fieldErrors = extra.fieldErrors;
    this.retryAfterSeconds = extra.retryAfterSeconds;
  }
}

/** Every error leaves the API in this one shape (RFC 9457, "problem details"). */
export function sendError(reply: FastifyReply, request: FastifyRequest, error: ApiError) {
  if (error.retryAfterSeconds !== undefined) reply.header("Retry-After", error.retryAfterSeconds);
  return reply
    .code(error.status)
    .header("Cache-Control", "no-store")
    .type("application/problem+json")
    .send(
      JSON.stringify({
        type: "about:blank",
        title: STATUS_CODES[error.status],
        status: error.status,
        detail: error.message,
        code: error.code,
        requestId: request.id,
        errors: error.fieldErrors,
      }),
    );
}

/** Fastify calls this for every thrown error. */
export function handleError(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  return sendError(reply, request, toApiError(error, request));
}

function toApiError(error: FastifyError | ApiError, request: FastifyRequest): ApiError {
  if (error instanceof ApiError) return error;

  if (error.validation) {
    const fieldErrors = error.validation.map((problem) => ({
      field: fieldName(problem),
      message: problem.message ?? "is not valid",
    }));
    const place = error.validationContext ?? "request";
    return new ApiError(400, "validation_failed", `The ${place} is not valid.`, { fieldErrors });
  }

  if (isDatabaseDown(error)) {
    log("ERROR", `request=${request.id} database not reachable: ${error.message}`);
    return new ApiError(503, "database_unavailable", "The database is not reachable. Try again soon.", {
      retryAfterSeconds: 2,
    });
  }

  // Fastify's own client errors, for example broken JSON (400) or a body that is too big (413).
  if (error.statusCode && error.statusCode < 500) {
    return new ApiError(error.statusCode, "bad_request", error.message);
  }

  // Unknown bug: log the details for us, but do not show them to the client.
  log("ERROR", `request=${request.id} ${error.stack ?? error.message}`);
  return new ApiError(500, "internal_error", "Something went wrong on our side.");
}

function fieldName(problem: { instancePath: string; params: Record<string, unknown> }): string {
  const name = problem.params.missingProperty ?? problem.params.additionalProperty;
  return typeof name === "string" ? name : problem.instancePath.slice(1).replaceAll("/", ".");
}

function isDatabaseDown(error: { code?: string; message: string }): boolean {
  const networkCodes = ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT"];
  // 57P01-57P03 = PostgreSQL is stopping or starting. 53300 = too many connections.
  const postgresCodes = ["57P01", "57P02", "57P03", "53300"];
  return (
    [...networkCodes, ...postgresCodes].includes(error.code ?? "") ||
    // The "pg" library gives these errors a message but no code.
    /timeout exceeded when trying to connect|Connection terminated/.test(error.message)
  );
}
