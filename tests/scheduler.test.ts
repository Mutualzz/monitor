import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import type { Announcement } from "../src/Alerter.ts";
import { config } from "../src/Config.ts";
import { Scheduler } from "../src/Scheduler.ts";
import { Store } from "../src/Store.ts";
import type { Monitor } from "../src/types.ts";

let healthy = true;
let requests = 0;
let server: http.Server;
let directory: string;
let monitor: Monitor;

before(async () => {
  config.retryDelayMs = 20;
  config.checkIntervalMs = 60_000;
  server = http.createServer((_, res) => {
    requests++;
    res
      .writeHead(healthy ? 200 : 503, { "Content-Type": "application/json" })
      .end(JSON.stringify({ status: healthy ? "ok" : "fail" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  monitor = {
    id: "api",
    name: "API",
    group: "core",
    kind: "http",
    url: `http://127.0.0.1:${port}/health`,
    expect: { jsonField: "status", jsonEquals: "ok" },
  };
  directory = mkdtempSync(path.join(tmpdir(), "monitor-test-"));
});

after(() => {
  server.close();
  rmSync(directory, { recursive: true, force: true });
});

const runOnce = async (store: Store, announcements: Announcement[]) => {
  const scheduler = new Scheduler(store, [monitor]);
  scheduler.onAnnouncement((announcement) => announcements.push(announcement));
  const before = requests;
  scheduler.start();
  const expected = healthy ? 1 : 2;
  while (requests - before < expected) await delay(10);
  await delay(50);
  scheduler.stop();
};

test("down after two failed tries is announced once, recovery after", async () => {
  const store = new Store(path.join(directory, "alerts.db"));
  const announcements: Announcement[] = [];

  healthy = true;
  await runOnce(store, announcements);
  assert.equal(announcements.length, 0);

  healthy = false;
  await runOnce(store, announcements);
  await runOnce(store, announcements);
  assert.deepEqual(
    announcements.map((announcement) => announcement.status),
    ["down"],
  );

  healthy = true;
  await runOnce(store, announcements);
  assert.deepEqual(
    announcements.map((announcement) => announcement.status),
    ["down", "up"],
  );
  assert.notEqual(announcements[1].downSince, null);
  store.close();
});

test("maintenance holds the alert until it ends", async () => {
  const store = new Store(path.join(directory, "maintenance.db"));
  const announcements: Announcement[] = [];

  healthy = true;
  await runOnce(store, announcements);

  const now = Date.now();
  store.startMaintenance(now, now + 60_000, "Deploy");
  healthy = false;
  await runOnce(store, announcements);
  assert.equal(announcements.length, 0);
  assert.equal(store.getState(monitor.id)?.status, "down");

  store.endMaintenance(Date.now());
  await runOnce(store, announcements);
  assert.deepEqual(
    announcements.map((announcement) => announcement.status),
    ["down"],
  );
  store.close();
});
