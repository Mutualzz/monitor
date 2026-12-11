import assert from "node:assert/strict";
import { test } from "node:test";
import { Alerter, formatDuration, toEmbed } from "../src/Alerter.ts";
import type { Monitor } from "../src/types.ts";

const monitor: Monitor = {
  id: "api",
  name: "API",
  group: "core",
  kind: "http",
  url: "http://127.0.0.1",
};

test("announcements close together go out as one message per 10", async () => {
  const messages: number[] = [];
  const alerter = new Alerter(async (embeds) => {
    messages.push(embeds.length);
  }, 60_000);

  for (let i = 0; i < 12; i++)
    alerter.announce({
      monitor,
      status: "down",
      at: 1000,
      message: null,
      downSince: null,
    });
  await alerter.flush();

  assert.deepEqual(messages, [10, 2]);
});

test("a failing sender doesn't throw", async () => {
  const alerter = new Alerter(async () => {
    throw new Error("Discord is down");
  }, 60_000);
  alerter.announce({
    monitor,
    status: "down",
    at: 1000,
    message: null,
    downSince: null,
  });
  await alerter.flush();
});

test("recovery embeds say how long it was down", () => {
  const embed = toEmbed({
    monitor,
    status: "up",
    at: 10 * 60_000,
    message: null,
    downSince: 0,
  });
  assert.equal(embed.title, "🟢 API is back up");
  assert.equal(embed.description, "Down for 10 min");
  assert.equal(formatDuration(125 * 60_000), "2 h 5 min");
});
