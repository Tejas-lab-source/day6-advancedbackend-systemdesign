import { Type, type Static, type TSchema } from "typebox";
import { SORTS } from "./cursor.ts";

// One schema does three things: it checks the input, gives us the TypeScript
// type, and appears in the OpenAPI docs. So these three can never disagree.

const MAX_INTEGER = 2_147_483_647; // Largest value of a PostgreSQL "integer".

/** Text with a length limit. PostgreSQL cannot store the character \u0000, so we refuse it here. */
const text = (minLength: number, maxLength: number, description?: string) =>
  Type.String({ minLength, maxLength, pattern: "^[^\\u0000]*$", ...(description && { description }) });

const strict = { additionalProperties: false }; // A typo in a field name is an error, not ignored.

export const DEFAULT_SORT = "-postedAt";
export const DEFAULT_LIMIT = 20;

const filterFields = {
  q: Type.Optional(text(1, 100, "Words to find in title, company and description")),
  location: Type.Optional(text(1, 60, "City, upper or lower case")),
  skills: Type.Optional(text(1, 200, "Comma separated. The job must have all of them: node,kafka")),
  salaryMin: Type.Optional(
    Type.Integer({ minimum: 0, maximum: MAX_INTEGER, description: "Jobs that can pay at least this (USD per year)" }),
  ),
  remote: Type.Optional(Type.Boolean()),
  sort: Type.Optional(
    Type.Enum([...SORTS], { default: DEFAULT_SORT, description: "A minus sign means highest or newest first" }),
  ),
  // The maximum protects us: nobody can ask for all 50,000 jobs in one request.
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, default: DEFAULT_LIMIT })),
};

export const SearchQuery = Type.Object(
  { ...filterFields, cursor: Type.Optional(text(1, 300, "nextCursor from the previous page")) },
  strict,
);
export const OffsetQuery = Type.Object(
  { ...filterFields, offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 1_000_000, default: 0 })) },
  strict,
);
export const JobParams = Type.Object({ jobId: Type.Integer({ minimum: 1, maximum: MAX_INTEGER }) });

export const NewJob = Type.Object(
  {
    title: text(3, 120),
    company: text(2, 120),
    location: text(2, 60),
    remote: Type.Boolean(),
    skills: Type.Array(text(1, 40), { minItems: 1, maxItems: 20 }),
    salaryMin: Type.Integer({ minimum: 0, maximum: MAX_INTEGER }),
    salaryMax: Type.Integer({ minimum: 0, maximum: MAX_INTEGER }),
    description: text(10, 5000),
  },
  strict,
);
export type NewJob = Static<typeof NewJob>;

export const NewApplication = Type.Object(
  { name: text(2, 100), email: Type.String({ format: "email", maxLength: 200 }) },
  strict,
);
export type NewApplication = Static<typeof NewApplication>;

export const ApplyHeaders = Type.Object({
  "idempotency-key": Type.String({
    pattern: "^[A-Za-z0-9_-]{8,64}$",
    description: "A new random id (UUID) per application. Send the same id again when you retry.",
  }),
});

const JobSummary = Type.Object({
  id: Type.Integer(),
  title: Type.String(),
  company: Type.String(),
  location: Type.String(),
  remote: Type.Boolean(),
  skills: Type.Array(Type.String()),
  salaryMin: Type.Integer(),
  salaryMax: Type.Integer(),
  postedAt: Type.String({ format: "date-time" }),
});
export type JobSummary = Static<typeof JobSummary>;

export const Job = Type.Object({
  ...JobSummary.properties,
  description: Type.String(),
  applicationCount: Type.Integer(),
});
export type Job = Static<typeof Job>;

export const JobPage = Type.Object({
  data: Type.Array(JobSummary),
  page: Type.Object({
    limit: Type.Integer(),
    nextCursor: Type.Union([Type.String(), Type.Null()], { description: "null on the last page" }),
  }),
});

export const Application = Type.Object({
  id: Type.Integer(),
  jobId: Type.Integer(),
  name: Type.String(),
  email: Type.String(),
  createdAt: Type.String({ format: "date-time" }),
});
export type Application = Static<typeof Application>;

const Problem = Type.Object({
  type: Type.String(),
  title: Type.String(),
  status: Type.Integer(),
  detail: Type.String(),
  code: Type.String(),
  requestId: Type.String(),
  errors: Type.Optional(Type.Array(Type.Object({ field: Type.String(), message: Type.String() }))),
});

/** Lists the possible error answers of a route in the OpenAPI docs. */
export function errorResponses(descriptions: Record<number, string>): Record<number, TSchema> {
  const all: Record<number, string> = {
    ...descriptions,
    429: "Too many requests. Wait for Retry-After seconds.",
    503: "Database not reachable",
  };
  return Object.fromEntries(
    Object.entries(all).map(([status, description]) => [
      status,
      { description, content: { "application/problem+json": { schema: Problem } } } as unknown as TSchema,
    ]),
  );
}
