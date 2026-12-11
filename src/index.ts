import { config } from "./Config.ts";
import { logger } from "./Logger.ts";
import { monitors } from "./monitors.ts";
import { Scheduler } from "./Scheduler.ts";
import { Store } from "./Store.ts";

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

const store = new Store(config.databasePath);
const scheduler = new Scheduler(store, monitors);

const prune = () => {
  try {
    store.prune(
      Date.now(),
      config.rawRetentionDays,
      config.rollupRetentionDays,
    );
  } catch (error) {
    logger.error("Pruning failed", error);
  }
};

prune();
const pruneTimer = setInterval(prune, PRUNE_INTERVAL_MS);
scheduler.start();
logger.info(
  `Watching ${monitors.length} monitors every ${config.checkIntervalMs / 1000} s`,
);

const shutdown = (signal: string) => {
  logger.info(`Stopping on ${signal}`);
  clearInterval(pruneTimer);
  scheduler.stop();
  store.close();
  process.exit(0);
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
