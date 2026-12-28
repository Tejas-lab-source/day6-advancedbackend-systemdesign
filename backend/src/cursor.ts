import { ApiError } from "./errors.ts";

export const SORTS = ["-postedAt", "-salaryMax", "salaryMax"] as const;
export type Sort = (typeof SORTS)[number];

/** A cursor is a bookmark: the sort value and id of the last job on the page. */
export type Cursor = { sort: Sort; value: string | number; id: number };

/** Base64url makes it safe inside a URL. It is not encryption, so never put secrets in it. */
export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify([cursor.sort, cursor.value, cursor.id])).toString("base64url");
}

/** The cursor comes back from the client, so we check it like any other input. */
export function decodeCursor(text: string, expectedSort: Sort): Cursor {
  let parts: unknown;
  try {
    parts = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
  } catch {
    throw invalidCursor("The cursor is not readable. Use nextCursor from the last response.");
  }
  if (!Array.isArray(parts) || parts.length !== 3) throw invalidCursor("The cursor is not valid.");

  const [sort, value, id] = parts;
  if (sort !== expectedSort) {
    throw invalidCursor("This cursor belongs to a different sort order. Start again without a cursor.");
  }
  const validValue = expectedSort === "-postedAt" ? isIsoDate(value) : isDatabaseInteger(value);
  if (!validValue || !isDatabaseInteger(id)) throw invalidCursor("The cursor is not valid.");
  return { sort: expectedSort, value, id };
}

function invalidCursor(detail: string): ApiError {
  return new ApiError(400, "invalid_cursor", detail);
}

function isDatabaseInteger(value: unknown): value is number {
  return Number.isInteger(value) && Math.abs(value as number) <= 2_147_483_647;
}

function isIsoDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}
