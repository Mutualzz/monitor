import { mkdirSync } from "fs";
import path from "path";
import { DatabaseSync } from "node:sqlite";
import type {
  CheckResult,
  IncidentImpact,
  IncidentStatus,
  MonitorStatus,
} from "./types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface MonitorState {
  status: MonitorStatus;
  since: number;
  lastCheckedAt: number;
  lastMessage: string | null;
  lastLatencyMs: number | null;
  announcedStatus: MonitorStatus | null;
  announcedSince: number | null;
}

interface MonitorStateRow {
  status: MonitorStatus;
  since: number;
  last_checked_at: number;
  last_message: string | null;
  last_latency_ms: number | null;
  announced_status: MonitorStatus | null;
  announced_since: number | null;
}

export interface MaintenanceWindow {
  id: number;
  startsAt: number;
  endsAt: number;
  reason: string | null;
}

interface MaintenanceRow {
  id: number;
  starts_at: number;
  ends_at: number;
  reason: string | null;
}

export interface DailyRollup {
  monitorId: string;
  day: string;
  total: number;
  up: number;
  upLatencyTotal: number;
}

export interface HourlyLatency {
  monitorId: string;
  hourStart: number;
  latencyMs: number;
}

const HOUR_MS = 60 * 60 * 1000;

export interface IncidentUpdate {
  id: number;
  status: IncidentStatus;
  body: string;
  createdAt: number;
  authorId: string | null;
}

export interface Incident {
  id: number;
  title: string;
  impact: IncidentImpact;
  status: IncidentStatus;
  monitorIds: string[];
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
  authorId: string | null;
  updates: IncidentUpdate[];
}

interface IncidentRow {
  id: number;
  title: string;
  impact: IncidentImpact;
  status: IncidentStatus;
  monitor_ids: string;
  created_at: number;
  updated_at: number;
  resolved_at: number | null;
  author_id: string | null;
}

interface IncidentUpdateRow {
  id: number;
  incident_id: number;
  status: IncidentStatus;
  body: string;
  created_at: number;
  author_id: string | null;
}

export interface NewIncident {
  title: string;
  impact: IncidentImpact;
  status: IncidentStatus;
  body: string;
  monitorIds: string[];
  authorId: string | null;
}

export interface NewIncidentUpdate {
  status: IncidentStatus;
  body: string;
  authorId: string | null;
}

const toMonitorState = (row: MonitorStateRow): MonitorState => ({
  status: row.status,
  since: row.since,
  lastCheckedAt: row.last_checked_at,
  lastMessage: row.last_message,
  lastLatencyMs: row.last_latency_ms,
  announcedStatus: row.announced_status,
  announcedSince: row.announced_since,
});

const toMaintenanceWindow = (row: MaintenanceRow): MaintenanceWindow => ({
  id: row.id,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  reason: row.reason,
});

const utcDay = (timestamp: number) =>
  new Date(timestamp).toISOString().slice(0, 10);

export class Store {
  private readonly database: DatabaseSync;

  constructor(databasePath: string) {
    mkdirSync(path.dirname(databasePath), { recursive: true });
    this.database = new DatabaseSync(databasePath);
    this.database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS checks (
        id INTEGER PRIMARY KEY,
        monitor_id TEXT NOT NULL,
        checked_at INTEGER NOT NULL,
        ok INTEGER NOT NULL,
        latency_ms INTEGER NOT NULL,
        attempts INTEGER NOT NULL,
        in_maintenance INTEGER NOT NULL DEFAULT 0,
        message TEXT
      );
      CREATE INDEX IF NOT EXISTS checks_monitor_time
        ON checks (monitor_id, checked_at);
      CREATE TABLE IF NOT EXISTS daily_rollups (
        monitor_id TEXT NOT NULL,
        day TEXT NOT NULL,
        total INTEGER NOT NULL,
        up INTEGER NOT NULL,
        up_latency_total INTEGER NOT NULL,
        PRIMARY KEY (monitor_id, day)
      );
      CREATE TABLE IF NOT EXISTS monitor_state (
        monitor_id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        since INTEGER NOT NULL,
        last_checked_at INTEGER NOT NULL,
        last_message TEXT,
        last_latency_ms INTEGER,
        announced_status TEXT,
        announced_since INTEGER
      );
      CREATE TABLE IF NOT EXISTS incidents (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        impact TEXT NOT NULL,
        status TEXT NOT NULL,
        monitor_ids TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        resolved_at INTEGER,
        author_id TEXT
      );
      CREATE TABLE IF NOT EXISTS incident_updates (
        id INTEGER PRIMARY KEY,
        incident_id INTEGER NOT NULL,
        status TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        author_id TEXT
      );
      CREATE INDEX IF NOT EXISTS incident_updates_incident
        ON incident_updates (incident_id);
      CREATE TABLE IF NOT EXISTS maintenance_windows (
        id INTEGER PRIMARY KEY,
        starts_at INTEGER NOT NULL,
        ends_at INTEGER NOT NULL,
        reason TEXT
      );
    `);
  }

  recordCheck(
    monitorId: string,
    result: CheckResult,
    attempts: number,
    checkedAt: number,
    inMaintenance: boolean,
  ) {
    const up = result.ok ? 1 : 0;
    this.database
      .prepare(
        `INSERT INTO checks (monitor_id, checked_at, ok, latency_ms, attempts, in_maintenance, message)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        monitorId,
        checkedAt,
        up,
        result.latencyMs,
        attempts,
        inMaintenance ? 1 : 0,
        result.message,
      );
    if (inMaintenance) return;
    this.database
      .prepare(
        `INSERT INTO daily_rollups (monitor_id, day, total, up, up_latency_total)
         VALUES (?, ?, 1, ?, ?)
         ON CONFLICT (monitor_id, day) DO UPDATE SET
           total = total + 1,
           up = up + excluded.up,
           up_latency_total = up_latency_total + excluded.up_latency_total`,
      )
      .run(monitorId, utcDay(checkedAt), up, up ? result.latencyMs : 0);
  }

  getState(monitorId: string): MonitorState | null {
    const row = this.database
      .prepare("SELECT * FROM monitor_state WHERE monitor_id = ?")
      .get(monitorId) as MonitorStateRow | undefined;
    return row ? toMonitorState(row) : null;
  }

  allStates(): Map<string, MonitorState> {
    const rows = this.database
      .prepare("SELECT * FROM monitor_state")
      .all() as unknown as (MonitorStateRow & { monitor_id: string })[];
    return new Map(rows.map((row) => [row.monitor_id, toMonitorState(row)]));
  }

  dailyRollups(fromDay: string): DailyRollup[] {
    return (
      this.database
        .prepare(
          "SELECT monitor_id, day, total, up, up_latency_total FROM daily_rollups WHERE day >= ? ORDER BY day",
        )
        .all(fromDay) as unknown as {
        monitor_id: string;
        day: string;
        total: number;
        up: number;
        up_latency_total: number;
      }[]
    ).map((row) => ({
      monitorId: row.monitor_id,
      day: row.day,
      total: row.total,
      up: row.up,
      upLatencyTotal: row.up_latency_total,
    }));
  }

  hourlyLatency(since: number): HourlyLatency[] {
    return (
      this.database
        .prepare(
          `SELECT monitor_id, (checked_at / ${HOUR_MS}) * ${HOUR_MS} AS hour_start, ROUND(AVG(latency_ms)) AS latency_ms
           FROM checks WHERE ok = 1 AND checked_at >= ?
           GROUP BY monitor_id, hour_start ORDER BY hour_start`,
        )
        .all(since) as unknown as {
        monitor_id: string;
        hour_start: number;
        latency_ms: number;
      }[]
    ).map((row) => ({
      monitorId: row.monitor_id,
      hourStart: row.hour_start,
      latencyMs: row.latency_ms,
    }));
  }

  latestCheckAt(): number | null {
    const row = this.database
      .prepare("SELECT MAX(checked_at) AS latest FROM checks")
      .get() as { latest: number | null } | undefined;
    return row?.latest ?? null;
  }

  saveState(monitorId: string, state: MonitorState) {
    this.database
      .prepare(
        `INSERT INTO monitor_state (monitor_id, status, since, last_checked_at, last_message, last_latency_ms, announced_status, announced_since)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (monitor_id) DO UPDATE SET
           status = excluded.status,
           since = excluded.since,
           last_checked_at = excluded.last_checked_at,
           last_message = excluded.last_message,
           last_latency_ms = excluded.last_latency_ms,
           announced_status = excluded.announced_status,
           announced_since = excluded.announced_since`,
      )
      .run(
        monitorId,
        state.status,
        state.since,
        state.lastCheckedAt,
        state.lastMessage,
        state.lastLatencyMs,
        state.announcedStatus,
        state.announcedSince,
      );
  }

  startMaintenance(startsAt: number, endsAt: number, reason: string | null) {
    const result = this.database
      .prepare(
        "INSERT INTO maintenance_windows (starts_at, ends_at, reason) VALUES (?, ?, ?)",
      )
      .run(startsAt, endsAt, reason);
    return Number(result.lastInsertRowid);
  }

  endMaintenance(now: number) {
    return Number(
      this.database
        .prepare(
          "UPDATE maintenance_windows SET ends_at = ? WHERE starts_at <= ? AND ends_at > ?",
        )
        .run(now, now, now).changes,
    );
  }

  activeMaintenance(now: number): MaintenanceWindow | null {
    const row = this.database
      .prepare(
        "SELECT id, starts_at, ends_at, reason FROM maintenance_windows WHERE starts_at <= ? AND ends_at > ? ORDER BY ends_at DESC LIMIT 1",
      )
      .get(now, now) as MaintenanceRow | undefined;
    return row ? toMaintenanceWindow(row) : null;
  }

  upcomingMaintenance(now: number): MaintenanceWindow[] {
    return (
      this.database
        .prepare(
          "SELECT id, starts_at, ends_at, reason FROM maintenance_windows WHERE ends_at > ? ORDER BY starts_at",
        )
        .all(now) as unknown as MaintenanceRow[]
    ).map(toMaintenanceWindow);
  }

  prune(now: number, rawRetentionDays: number, rollupRetentionDays: number) {
    this.database
      .prepare("DELETE FROM checks WHERE checked_at < ?")
      .run(now - rawRetentionDays * DAY_MS);
    this.database
      .prepare("DELETE FROM daily_rollups WHERE day < ?")
      .run(utcDay(now - rollupRetentionDays * DAY_MS));
    this.database
      .prepare("DELETE FROM maintenance_windows WHERE ends_at < ?")
      .run(now - rollupRetentionDays * DAY_MS);
    this.database
      .prepare(
        "DELETE FROM incident_updates WHERE incident_id IN (SELECT id FROM incidents WHERE resolved_at < ?)",
      )
      .run(now - rollupRetentionDays * DAY_MS);
    this.database
      .prepare("DELETE FROM incidents WHERE resolved_at < ?")
      .run(now - rollupRetentionDays * DAY_MS);
  }

  createIncident(incident: NewIncident, now: number) {
    const resolvedAt = incident.status === "resolved" ? now : null;
    const result = this.database
      .prepare(
        `INSERT INTO incidents (title, impact, status, monitor_ids, created_at, updated_at, resolved_at, author_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        incident.title,
        incident.impact,
        incident.status,
        JSON.stringify(incident.monitorIds),
        now,
        now,
        resolvedAt,
        incident.authorId,
      );
    const incidentId = Number(result.lastInsertRowid);
    this.insertIncidentUpdate(incidentId, incident, now);
    return incidentId;
  }

  addIncidentUpdate(
    incidentId: number,
    update: NewIncidentUpdate,
    now: number,
  ) {
    const changed = this.database
      .prepare(
        `UPDATE incidents SET status = ?, updated_at = ?,
           resolved_at = CASE WHEN ? = 'resolved' THEN COALESCE(resolved_at, ?) ELSE NULL END
         WHERE id = ?`,
      )
      .run(update.status, now, update.status, now, incidentId).changes;
    if (Number(changed) === 0) return false;
    this.insertIncidentUpdate(incidentId, update, now);
    return true;
  }

  deleteIncident(incidentId: number) {
    this.database
      .prepare("DELETE FROM incident_updates WHERE incident_id = ?")
      .run(incidentId);
    return (
      Number(
        this.database
          .prepare("DELETE FROM incidents WHERE id = ?")
          .run(incidentId).changes,
      ) > 0
    );
  }

  listIncidents(resolvedSince: number): Incident[] {
    const rows = this.database
      .prepare(
        "SELECT * FROM incidents WHERE resolved_at IS NULL OR resolved_at >= ? ORDER BY created_at DESC",
      )
      .all(resolvedSince) as unknown as IncidentRow[];
    if (rows.length === 0) return [];

    const placeholders = rows.map(() => "?").join(", ");
    const updates = this.database
      .prepare(
        `SELECT * FROM incident_updates WHERE incident_id IN (${placeholders}) ORDER BY created_at DESC, id DESC`,
      )
      .all(...rows.map((row) => row.id)) as unknown as IncidentUpdateRow[];

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      impact: row.impact,
      status: row.status,
      monitorIds: JSON.parse(row.monitor_ids) as string[],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      resolvedAt: row.resolved_at,
      authorId: row.author_id,
      updates: updates
        .filter((update) => update.incident_id === row.id)
        .map((update) => ({
          id: update.id,
          status: update.status,
          body: update.body,
          createdAt: update.created_at,
          authorId: update.author_id,
        })),
    }));
  }

  private insertIncidentUpdate(
    incidentId: number,
    update: NewIncidentUpdate,
    now: number,
  ) {
    this.database
      .prepare(
        "INSERT INTO incident_updates (incident_id, status, body, created_at, author_id) VALUES (?, ?, ?, ?, ?)",
      )
      .run(incidentId, update.status, update.body, now, update.authorId);
  }

  close() {
    this.database.close();
  }
}
