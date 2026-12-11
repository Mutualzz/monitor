import { setTimeout as delay } from "timers/promises";
import { logger } from "./Logger.ts";
import type { Monitor, MonitorStatus } from "./types.ts";

const BATCH_WAIT_MS = 5_000;
const MAX_EMBEDS_PER_MESSAGE = 10;
const DOWN_COLOR = 0xe03131;
const UP_COLOR = 0x2f9e44;

export interface Announcement {
  monitor: Monitor;
  status: MonitorStatus;
  at: number;
  message: string | null;
  downSince: number | null;
}

interface DiscordEmbed {
  title: string;
  description?: string;
  color: number;
  timestamp: string;
}

export type MessageSender = (embeds: DiscordEmbed[]) => Promise<void>;

export const formatDuration = (milliseconds: number) => {
  const minutes = Math.max(1, Math.round(milliseconds / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes === 0 ? `${hours} h` : `${hours} h ${restMinutes} min`;
};

export const toEmbed = (announcement: Announcement): DiscordEmbed => {
  const { monitor, status, at, message, downSince } = announcement;
  if (status === "down")
    return {
      title: `🔴 ${monitor.name} is down`,
      description: message ?? undefined,
      color: DOWN_COLOR,
      timestamp: new Date(at).toISOString(),
    };

  return {
    title: `🟢 ${monitor.name} is back up`,
    description:
      downSince === null
        ? undefined
        : `Down for ${formatDuration(at - downSince)}`,
    color: UP_COLOR,
    timestamp: new Date(at).toISOString(),
  };
};

export const discordWebhookSender =
  (webhookUrl: string): MessageSender =>
  async (embeds) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "Mutualzz Status", embeds }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) return;

      if (response.status === 429 && attempt === 0) {
        const body = (await response.json().catch(() => ({}))) as {
          retry_after?: number;
        };
        await delay(Math.ceil((body.retry_after ?? 1) * 1000));
        continue;
      }

      throw new Error(`Discord answered ${response.status}`);
    }
  };

export class Alerter {
  private pending: Announcement[] = [];
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly send: MessageSender | null,
    private readonly batchWaitMs = BATCH_WAIT_MS,
  ) {}

  announce(announcement: Announcement) {
    this.pending.push(announcement);
    this.timer ??= setTimeout(() => void this.flush(), this.batchWaitMs);
  }

  async flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const batch = this.pending;
    this.pending = [];
    if (batch.length === 0) return;

    if (!this.send) {
      for (const announcement of batch)
        logger.info(`Alert (no webhook set): ${toEmbed(announcement).title}`);
      return;
    }

    for (let i = 0; i < batch.length; i += MAX_EMBEDS_PER_MESSAGE) {
      const embeds = batch.slice(i, i + MAX_EMBEDS_PER_MESSAGE).map(toEmbed);
      try {
        await this.send(embeds);
      } catch (error) {
        logger.error("Sending alert failed", error);
      }
    }
  }
}
