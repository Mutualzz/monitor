const readSeconds = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

export const config = {
  databasePath: process.env.MONITOR_DB_PATH || "./data/monitor.db",
  checkIntervalMs: readSeconds("CHECK_INTERVAL_SECONDS", 60) * 1000,
  retryDelayMs: 20_000,
  requestTimeoutMs: 10_000,
  rawRetentionDays: 30,
  rollupRetentionDays: 90,
  userAgent: "MutualzzMonitor/1.0",
};
