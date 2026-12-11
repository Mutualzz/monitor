import { mkdirSync } from "fs";
import path from "path";
import { DatabaseSync } from "node:sqlite";
import type { CheckResult, MonitorStatus } from "./types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface MonitorState {
  status: MonitorStatus;
  since: number;
  lastCheckedAt: number;
  lastMessage: string | null;
}

interface MonitorStateRow {
  status: MonitorStatus;
  since: number;
  last_checked_at: number;
  last_message: string | null;
}

const utcDay = (timestamp: number) =>
  new Date(timestamp).toISOString().slice(0, 10);

export class Store {
  private readonly database: DatabaseSync;

  constructor(databasePath: string) {
    mkdirSync(path.dirname(databasePath), { recursive: true });
    this.database = new DatabaseSync(databasePath);
    this.database.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS checks (
        id INTEGER PRIMARY KEY,
        monitor_id TEXT NOT NULL,
        checked_at INTEGER NOT NULL,
        ok INTEGER NOT NULL,
        latency_ms INTEGER NOT NULL,
        attempts INTEGER NOT NULL,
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
        last_message TEXT
      );
    `);
  }

  recordCheck(
    monitorId: string,
    result: CheckResult,
    attempts: number,
    checkedAt: number,
  ) {
    const up = result.ok ? 1 : 0;
    this.database
      .prepare(
        `INSERT INTO checks (monitor_id, checked_at, ok, latency_ms, attempts, message)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        monitorId,
        checkedAt,
        up,
        result.latencyMs,
        attempts,
        result.message,
      );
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
      .prepare(
        "SELECT status, since, last_checked_at, last_message FROM monitor_state WHERE monitor_id = ?",
      )
      .get(monitorId) as MonitorStateRow | undefined;
    if (!row) return null;
    return {
      status: row.status,
      since: row.since,
      lastCheckedAt: row.last_checked_at,
      lastMessage: row.last_message,
    };
  }

  saveState(monitorId: string, state: MonitorState) {
    this.database
      .prepare(
        `INSERT INTO monitor_state (monitor_id, status, since, last_checked_at, last_message)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (monitor_id) DO UPDATE SET
           status = excluded.status,
           since = excluded.since,
           last_checked_at = excluded.last_checked_at,
           last_message = excluded.last_message`,
      )
      .run(
        monitorId,
        state.status,
        state.since,
        state.lastCheckedAt,
        state.lastMessage,
      );
  }

  prune(now: number, rawRetentionDays: number, rollupRetentionDays: number) {
    this.database
      .prepare("DELETE FROM checks WHERE checked_at < ?")
      .run(now - rawRetentionDays * DAY_MS);
    this.database
      .prepare("DELETE FROM daily_rollups WHERE day < ?")
      .run(utcDay(now - rollupRetentionDays * DAY_MS));
  }

  close() {
    this.database.close();
  }
}
