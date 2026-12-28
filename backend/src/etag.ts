import { createHash } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { log } from "./logger.ts";

/** An ETag is a fingerprint of the response body: same body, same tag. */
export function createEtag(body: string): string {
  return `"${createHash("sha256").update(body).digest("base64url").slice(0, 22)}"`;
}

/** If-None-Match can hold one tag, a list of tags, or "*". */
export function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  if (ifNoneMatch.trim() === "*") return true;
  // "W/" marks a weak tag. For GET the standard says to ignore that mark.
  return ifNoneMatch.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag);
}

/** Runs just before a response is sent. Turns 200 into 304 if the client has this version. */
export async function addEtag(request: FastifyRequest, reply: FastifyReply, payload: unknown) {
  if (request.method !== "GET" || reply.statusCode !== 200 || typeof payload !== "string") {
    return payload;
  }
  const etag = createEtag(payload);
  // "no-cache" does not mean "do not store". It means "store it, but ask me before you use it".
  reply.header("ETag", etag).header("Cache-Control", "no-cache");

  if (!etagMatches(request.headers["if-none-match"], etag)) return payload;

  log("CACHE", `ETag ${etag} still matches -> 304, ${Buffer.byteLength(payload)} bytes not sent`);
  reply.code(304).removeHeader("Content-Type").removeHeader("Content-Length");
  return null;
}
