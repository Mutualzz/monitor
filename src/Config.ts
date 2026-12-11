const readSeconds = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

export const config = {
  databasePath: process.env.MONITOR_DB_PATH || "./data/monitor.db",
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || null,
  adminToken: process.env.MONITOR_ADMIN_TOKEN || null,
  apiHost: process.env.MONITOR_HOST || "127.0.0.1",
  apiPort: Number(process.env.MONITOR_PORT) || 3040,
  checkIntervalMs: readSeconds("CHECK_INTERVAL_SECONDS", 60) * 1000,
  retryDelayMs: 20_000,
  requestTimeoutMs: 10_000,
  rawRetentionDays: 30,
  rollupRetentionDays: 90,
  userAgent: "MutualzzMonitor/1.0",
};
