import { setTimeout as delay } from "timers/promises";
import { runCheck } from "./checks/index.ts";
import { config } from "./Config.ts";
import { logger } from "./Logger.ts";
import type { MonitorState, Store } from "./Store.ts";
import type { CheckResult, Monitor, MonitorStatus } from "./types.ts";

const STAGGER_MS = 2_000;

export interface Transition {
  monitor: Monitor;
  previous: MonitorStatus | null;
  current: MonitorState;
}

type TransitionListener = (transition: Transition) => void;

export class Scheduler {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly listeners: TransitionListener[] = [];
  private readonly abort = new AbortController();

  constructor(
    private readonly store: Store,
    private readonly monitors: Monitor[],
  ) {}

  onTransition(listener: TransitionListener) {
    this.listeners.push(listener);
  }

  start() {
    this.monitors.forEach((monitor, index) =>
      this.schedule(monitor, index * STAGGER_MS),
    );
  }

  stop() {
    this.abort.abort();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  private schedule(monitor: Monitor, waitMs: number) {
    if (this.abort.signal.aborted) return;
    const timer = setTimeout(async () => {
      try {
        await this.runMonitor(monitor);
      } catch (error) {
        logger.error(`Monitor ${monitor.id} crashed`, error);
      }
      this.schedule(monitor, monitor.intervalMs ?? config.checkIntervalMs);
    }, waitMs);
    this.timers.set(monitor.id, timer);
  }

  private async runMonitor(monitor: Monitor) {
    let result: CheckResult = await runCheck(monitor);
    let attempts = 1;

    if (!result.ok) {
      try {
        await delay(config.retryDelayMs, undefined, {
          signal: this.abort.signal,
        });
      } catch {
        return;
      }
      result = await runCheck(monitor);
      attempts = 2;
    }

    if (this.abort.signal.aborted) return;

    const checkedAt = Date.now();
    this.store.recordCheck(monitor.id, result, attempts, checkedAt);

    const status: MonitorStatus = result.ok ? "up" : "down";
    const previous = this.store.getState(monitor.id);
    const current: MonitorState = {
      status,
      since:
        previous && previous.status === status ? previous.since : checkedAt,
      lastCheckedAt: checkedAt,
      lastMessage: result.message,
    };
    this.store.saveState(monitor.id, current);

    if (previous?.status === status) return;

    logger.info(
      `${monitor.name} is ${status}${result.message ? ` (${result.message})` : ""}`,
    );
    for (const listener of this.listeners)
      listener({ monitor, previous: previous?.status ?? null, current });
  }
}
