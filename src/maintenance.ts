import { config } from "./Config.ts";
import { Store } from "./Store.ts";

const USAGE = `Usage:
  maintenance start <minutes> [reason]   quiet alerts and skip uptime from now for <minutes>
  maintenance stop                       end the current window now
  maintenance list                       show current and upcoming windows`;

const formatTime = (timestamp: number) =>
  new Date(timestamp).toISOString().replace("T", " ").slice(0, 16) + " UTC";

export const runMaintenanceCommand = (args: string[]) => {
  const [action, ...rest] = args;
  const store = new Store(config.databasePath);
  const now = Date.now();

  try {
    if (action === "start") {
      const minutes = Number(rest[0]);
      if (!Number.isFinite(minutes) || minutes <= 0) {
        console.error(USAGE);
        return 1;
      }
      const reason = rest.slice(1).join(" ").trim() || null;
      const endsAt = now + minutes * 60_000;
      store.startMaintenance(now, endsAt, reason);
      console.log(`Maintenance until ${formatTime(endsAt)}`);
      return 0;
    }

    if (action === "stop") {
      const ended = store.endMaintenance(now);
      console.log(
        ended > 0 ? "Maintenance ended" : "No maintenance was running",
      );
      return 0;
    }

    if (action === "list") {
      const windows = store.upcomingMaintenance(now);
      if (windows.length === 0) console.log("No maintenance planned");
      for (const window of windows)
        console.log(
          `${formatTime(window.startsAt)} to ${formatTime(window.endsAt)}${window.reason ? `: ${window.reason}` : ""}`,
        );
      return 0;
    }

    console.error(USAGE);
    return 1;
  } finally {
    store.close();
  }
};
