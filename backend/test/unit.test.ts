import { describe, expect, test } from "vitest";
import { decodeCursor, encodeCursor } from "../src/cursor.ts";
import { createEtag, etagMatches } from "../src/etag.ts";
import { TokenBucketLimiter } from "../src/rateLimiter.ts";

describe("cursor", () => {
  const cursor = { sort: "-postedAt", value: "2026-01-02T03:04:05.678Z", id: 42 } as const;

  test("survives encoding and decoding", () => {
    expect(decodeCursor(encodeCursor(cursor), "-postedAt")).toEqual(cursor);
  });

  test("is refused when the sort order is different", () => {
    expect(() => decodeCursor(encodeCursor(cursor), "salaryMax")).toThrow("different sort order");
  });

  test.each([
    ["not base64 json", "hello"],
    ["wrong shape", toCursor({ id: 1 })],
    ["bad date", toCursor(["-postedAt", "yesterday", 1])],
    ["impossible date", toCursor(["-postedAt", "2026-13-45T00:00:00.000Z", 1])],
    ["id is text", toCursor(["-postedAt", cursor.value, "1; DROP TABLE jobs"])],
  ])("is refused when it is broken: %s", (_name, text) => {
    expect(() => decodeCursor(text, "-postedAt")).toThrow(/cursor/i);
  });

  function toCursor(value: unknown) {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
  }
});

describe("etag", () => {
  test("same body gives the same tag, different body gives a different tag", () => {
    expect(createEtag("a")).toBe(createEtag("a"));
    expect(createEtag("a")).not.toBe(createEtag("b"));
  });

  test("understands one tag, lists, weak tags and *", () => {
    expect(etagMatches('"abc"', '"abc"')).toBe(true);
    expect(etagMatches('"x", W/"abc"', '"abc"')).toBe(true);
    expect(etagMatches("*", '"abc"')).toBe(true);
    expect(etagMatches('"x"', '"abc"')).toBe(false);
    expect(etagMatches(undefined, '"abc"')).toBe(false);
  });
});

describe("token bucket", () => {
  test("allows a burst up to the capacity, then refuses", () => {
    const limiter = new TokenBucketLimiter({ capacity: 3, refillPerSecond: 1 });
    const results = [1, 2, 3, 4].map(() => limiter.take("a", 0));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results.map((r) => r.remaining)).toEqual([2, 1, 0, 0]);
    expect(results[3]!.retryAfterSeconds).toBe(1);
  });

  test("waiting for Retry-After is enough to get one more request", () => {
    const limiter = new TokenBucketLimiter({ capacity: 1, refillPerSecond: 0.25 });
    limiter.take("a", 0);
    const refused = limiter.take("a", 1000);
    expect(refused).toMatchObject({ allowed: false, retryAfterSeconds: 3 });
    expect(limiter.take("a", 4000).allowed).toBe(true);
  });

  test("never holds more tokens than the capacity", () => {
    const limiter = new TokenBucketLimiter({ capacity: 2, refillPerSecond: 1 });
    limiter.take("a", 0);
    expect(limiter.take("a", 3_600_000).remaining).toBe(1);
  });

  test("clients do not share a bucket, and full buckets are forgotten", () => {
    const limiter = new TokenBucketLimiter({ capacity: 1, refillPerSecond: 1 });
    limiter.take("a", 0);
    expect(limiter.take("b", 500).allowed).toBe(true);
    limiter.removeFullBuckets(1000);
    expect(limiter.size).toBe(1);
  });
});
