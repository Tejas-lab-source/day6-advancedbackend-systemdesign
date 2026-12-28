import type { PoolClient } from "pg";

// SIMULATED DATA. Every company name starts with "Fake" so nobody can mix it up with a real one.

const ANIMALS = ["Otter", "Falcon", "Panda", "Lynx", "Koala", "Heron", "Badger", "Gecko", "Walrus", "Toucan"];
const BUSINESSES = ["Labs", "Systems", "Cloud", "Payments", "Robotics", "Logistics", "Health", "Games"];
const LOCATIONS = [
  "Bengaluru", "Hyderabad", "Pune", "Chennai", "Mumbai", "Delhi",
  "London", "Berlin", "Amsterdam", "Toronto", "New York", "Singapore",
];
const LEVELS = [
  { name: "Junior", baseSalary: 40_000 },
  { name: "Mid-level", baseSalary: 70_000 },
  { name: "Senior", baseSalary: 110_000 },
  { name: "Lead", baseSalary: 145_000 },
];
const ROLES = [
  { name: "Backend Engineer", skills: ["node", "typescript", "postgresql", "redis", "kafka", "docker"] },
  { name: "Java Developer", skills: ["java", "spring", "postgresql", "kafka", "docker", "aws"] },
  { name: "Go Developer", skills: ["go", "grpc", "kubernetes", "postgresql", "redis", "docker"] },
  { name: "Frontend Engineer", skills: ["react", "typescript", "css", "vite", "graphql", "testing"] },
  { name: "Data Engineer", skills: ["python", "sql", "spark", "airflow", "kafka", "aws"] },
  { name: "Platform Engineer", skills: ["kubernetes", "terraform", "aws", "linux", "go", "docker"] },
];

const MINUTES_IN_90_DAYS = 90 * 24 * 60;
const BATCH_SIZE = 5_000;

/** Tiny random generator (mulberry32). The same start number always gives the same jobs. */
export function createRandom(state: number): () => number {
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function createFakeJob(random: () => number, now: number) {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const role = pick(ROLES);
  const level = pick(LEVELS);
  const company = `Fake ${pick(ANIMALS)} ${pick(BUSINESSES)}`;
  // Every job has the main skill of its role, plus about half of the others.
  const skills = role.skills.filter((_, index) => index === 0 || random() < 0.5);
  const salaryMin = level.baseSalary + Math.floor(random() * 20) * 1000;
  return {
    title: `${level.name} ${role.name}`,
    company,
    location: pick(LOCATIONS),
    remote: random() < 0.35,
    skills,
    salary_min: salaryMin,
    salary_max: salaryMin + 10_000 + Math.floor(random() * 20) * 1000,
    description: `Simulated job. ${company} is looking for a ${level.name} ${role.name} who enjoys ${skills.join(", ")}.`,
    // Whole minutes, so some jobs share the same time. That tests the tie-breaker.
    posted_at: new Date(now - Math.floor(random() * MINUTES_IN_90_DAYS) * 60_000).toISOString(),
  };
}

/** Inserts in batches: one INSERT per job would be much slower. */
export async function seedJobs(client: PoolClient, count: number): Promise<void> {
  const random = createRandom(6);
  const now = Math.floor(Date.now() / 60_000) * 60_000;
  for (let done = 0; done < count; done += BATCH_SIZE) {
    const size = Math.min(BATCH_SIZE, count - done);
    const batch = Array.from({ length: size }, () => createFakeJob(random, now));
    await client.query(
      `INSERT INTO jobs (title, company, location, remote, skills, salary_min, salary_max, description, posted_at)
       SELECT title, company, location, remote, skills, salary_min, salary_max, description, posted_at
       FROM jsonb_to_recordset($1::jsonb) AS job(
         title text, company text, location text, remote boolean, skills text[],
         salary_min integer, salary_max integer, description text, posted_at timestamptz)`,
      [JSON.stringify(batch)],
    );
  }
}
