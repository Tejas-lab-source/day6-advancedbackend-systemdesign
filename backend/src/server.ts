import { buildApp } from "./app.ts";
import { deleteOldKeys } from "./applicationsRepository.ts";
import { config } from "./config.ts";
import { createPool, prepareDatabase } from "./database.ts";
import { log } from "./logger.ts";

const pool = createPool(config.databaseUrl);
await prepareDatabase(pool, config.seedJobs);

const removeOldKeys = () =>
  deleteOldKeys(pool).catch((error: Error) => log("ERROR", `could not delete old keys: ${error.message}`));
await removeOldKeys();
setInterval(removeOldKeys, 60 * 60 * 1000).unref();

const app = await buildApp({ pool, rateLimit: config.rateLimit });
await app.listen({ port: config.port, host: "0.0.0.0" });

const { capacity, refillPerSecond } = config.rateLimit;
log("START", `rate limit: ${capacity} requests at once, then ${refillPerSecond} per second`);
log("START", `API listening on port ${config.port} (docs at /docs)`);

// Finish the running requests before we stop, so a deploy does not cut anyone off.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    log("STOP", `${signal} received, finishing open requests`);
    await app.close();
    await pool.end();
  });
}
