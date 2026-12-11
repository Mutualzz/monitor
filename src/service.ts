import { Alerter, discordWebhookSender } from "./Alerter.ts";
import { createApiServer } from "./api/Server.ts";
import { config } from "./Config.ts";
import { logger } from "./Logger.ts";
import { monitors } from "./monitors.ts";
import { Scheduler } from "./Scheduler.ts";
import { Store } from "./Store.ts";

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

export const startService = () => {
  const store = new Store(config.databasePath);
  const scheduler = new Scheduler(store, monitors);
  const alerter = new Alerter(
    config.discordWebhookUrl
      ? discordWebhookSender(config.discordWebhookUrl)
      : null,
  );
  scheduler.onAnnouncement((announcement) => alerter.announce(announcement));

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
  const apiServer = createApiServer(store, monitors);
  apiServer.listen(config.apiPort, config.apiHost, () =>
    logger.info(`API on http://${config.apiHost}:${config.apiPort}`),
  );
  logger.info(
    `Watching ${monitors.length} monitors every ${config.checkIntervalMs / 1000} s${config.discordWebhookUrl ? "" : ", no Discord webhook set"}`,
  );

  const shutdown = async (signal: string) => {
    logger.info(`Stopping on ${signal}`);
    clearInterval(pruneTimer);
    scheduler.stop();
    apiServer.close();
    await alerter.flush();
    store.close();
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
};
