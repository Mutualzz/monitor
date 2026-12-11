import type { Incident, MaintenanceWindow, Store } from "../Store.ts";
import type { Monitor, MonitorGroup } from "../types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const GROUP_ORDER: MonitorGroup[] = ["core", "media", "other"];

export type PublicMonitorStatus = "up" | "down" | "maintenance" | "unknown";
export type OverallStatus =
  | "operational"
  | "degraded"
  | "outage"
  | "maintenance";

interface PublicMaintenance {
  startsAt: number;
  endsAt: number;
  reason: string | null;
}

const toPublicMaintenance = (window: MaintenanceWindow): PublicMaintenance => ({
  startsAt: window.startsAt,
  endsAt: window.endsAt,
  reason: window.reason,
});

const INCIDENT_HISTORY_DAYS = 14;

export const toPublicIncident = (incident: Incident) => ({
  id: incident.id,
  title: incident.title,
  impact: incident.impact,
  status: incident.status,
  monitorIds: incident.monitorIds,
  createdAt: incident.createdAt,
  updatedAt: incident.updatedAt,
  resolvedAt: incident.resolvedAt,
  updates: incident.updates.map((update) => ({
    id: update.id,
    status: update.status,
    body: update.body,
    createdAt: update.createdAt,
  })),
});

export const buildIncidents = (store: Store, now: number) => ({
  days: INCIDENT_HISTORY_DAYS,
  incidents: store
    .listIncidents(now - INCIDENT_HISTORY_DAYS * DAY_MS)
    .map(toPublicIncident),
});

const utcDay = (timestamp: number) =>
  new Date(timestamp).toISOString().slice(0, 10);

export const buildStatus = (store: Store, monitors: Monitor[], now: number) => {
  const states = store.allStates();
  const activeMaintenance = store.activeMaintenance(now);
  const upcoming = store
    .upcomingMaintenance(now)
    .filter((window) => window.startsAt > now);

  const publicMonitors = monitors.map((monitor) => {
    const state = states.get(monitor.id);
    let status: PublicMonitorStatus = state?.status ?? "unknown";
    if (status === "down" && activeMaintenance) status = "maintenance";
    return {
      id: monitor.id,
      name: monitor.name,
      group: monitor.group,
      status,
      since: state?.since ?? null,
      latencyMs: state?.lastLatencyMs ?? null,
    };
  });

  const activeIncidents = store
    .listIncidents(now)
    .filter((incident) => incident.resolvedAt === null);
  const downMonitors = publicMonitors.filter(
    (monitor) => monitor.status === "down",
  );
  const coreDown = downMonitors.some((monitor) => monitor.group === "core");
  const majorIncident = activeIncidents.some(
    (incident) => incident.impact === "major",
  );

  let status: OverallStatus = "operational";
  if (activeMaintenance) status = "maintenance";
  if (downMonitors.length > 0 || activeIncidents.length > 0)
    status = coreDown || majorIncident ? "outage" : "degraded";

  return {
    status,
    updatedAt: store.latestCheckAt(),
    maintenance: activeMaintenance
      ? toPublicMaintenance(activeMaintenance)
      : null,
    upcomingMaintenance: upcoming.map(toPublicMaintenance),
    incidents: activeIncidents.map(toPublicIncident),
    groups: GROUP_ORDER.map((group) => ({
      id: group,
      monitors: publicMonitors
        .filter((monitor) => monitor.group === group)
        .map(({ group: _group, ...monitor }) => monitor),
    })).filter((group) => group.monitors.length > 0),
  };
};

export const buildHistory = (
  store: Store,
  monitors: Monitor[],
  now: number,
  days: number,
) => {
  const rollups = store.dailyRollups(utcDay(now - (days - 1) * DAY_MS));
  const hourly = store.hourlyLatency(now - DAY_MS);

  return {
    days,
    monitors: monitors.map((monitor) => {
      const own = rollups.filter((rollup) => rollup.monitorId === monitor.id);
      const total = own.reduce((sum, rollup) => sum + rollup.total, 0);
      const up = own.reduce((sum, rollup) => sum + rollup.up, 0);
      return {
        id: monitor.id,
        uptime: total > 0 ? up / total : null,
        daily: own.map((rollup) => ({
          day: rollup.day,
          uptime: rollup.total > 0 ? rollup.up / rollup.total : null,
          latencyMs:
            rollup.up > 0
              ? Math.round(rollup.upLatencyTotal / rollup.up)
              : null,
        })),
        hourlyLatency: hourly
          .filter((entry) => entry.monitorId === monitor.id)
          .map((entry) => ({
            hourStart: entry.hourStart,
            latencyMs: entry.latencyMs,
          })),
      };
    }),
  };
};
