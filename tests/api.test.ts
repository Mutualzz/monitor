import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { createApiServer } from "../src/api/Server.ts";
import { config } from "../src/Config.ts";
import { Store } from "../src/Store.ts";
import type { Monitor } from "../src/types.ts";

const ADMIN_TOKEN = "test-admin-token";
const monitors: Monitor[] = [
  { id: "api", name: "API", group: "core", kind: "http", url: "http://a" },
  { id: "cdn", name: "CDN", group: "media", kind: "http", url: "http://b" },
  { id: "git", name: "Git", group: "other", kind: "http", url: "http://c" },
];

let directory: string;
let store: Store;
let server: Server;
let baseUrl: string;

before(async () => {
  config.adminToken = ADMIN_TOKEN;
  directory = mkdtempSync(path.join(tmpdir(), "monitor-api-"));
  store = new Store(path.join(directory, "api.db"));
  const now = Date.now();

  store.recordCheck(
    "api",
    { ok: true, latencyMs: 40, message: null },
    1,
    now,
    false,
  );
  store.recordCheck(
    "cdn",
    { ok: false, latencyMs: 10_000, message: "secret-host.internal timed out" },
    2,
    now,
    false,
  );
  store.saveState("api", {
    status: "up",
    since: now - 1000,
    lastCheckedAt: now,
    lastMessage: null,
    lastLatencyMs: 40,
    announcedStatus: "up",
    announcedSince: now - 1000,
  });
  store.saveState("cdn", {
    status: "down",
    since: now - 500,
    lastCheckedAt: now,
    lastMessage: "secret-host.internal timed out",
    lastLatencyMs: null,
    announcedStatus: "down",
    announcedSince: now - 500,
  });

  server = createApiServer(store, monitors);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.close();
  store.close();
  rmSync(directory, { recursive: true, force: true });
});

test("status shows each monitor without failure messages", async () => {
  const response = await fetch(`${baseUrl}/api/status`);
  const text = await response.text();
  const body = JSON.parse(text);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(body.status, "degraded");
  assert.deepEqual(
    body.groups.map((group: { id: string }) => group.id),
    ["core", "media", "other"],
  );
  const cdn = body.groups[1].monitors[0];
  assert.equal(cdn.status, "down");
  assert.equal(body.groups[2].monitors[0].status, "unknown");
  assert.equal(text.includes("secret-host"), false);
});

test("history gives uptime per monitor and day", async () => {
  const body = await (await fetch(`${baseUrl}/api/history`)).json();
  const api = body.monitors.find(
    (monitor: { id: string }) => monitor.id === "api",
  );
  const cdn = body.monitors.find(
    (monitor: { id: string }) => monitor.id === "cdn",
  );

  assert.equal(api.uptime, 1);
  assert.equal(api.daily[0].latencyMs, 40);
  assert.equal(api.hourlyLatency.length, 1);
  assert.equal(cdn.uptime, 0);
  assert.equal(cdn.daily[0].latencyMs, null);
});

test("maintenance needs the admin token", async () => {
  const anonymous = await fetch(`${baseUrl}/api/maintenance`, {
    method: "POST",
    body: JSON.stringify({ minutes: 10 }),
  });
  assert.equal(anonymous.status, 401);

  const wrong = await fetch(`${baseUrl}/api/maintenance`, {
    method: "POST",
    headers: { Authorization: "Bearer nope" },
    body: JSON.stringify({ minutes: 10 }),
  });
  assert.equal(wrong.status, 401);
});

test("starting and ending maintenance changes the status", async () => {
  const headers = { Authorization: `Bearer ${ADMIN_TOKEN}` };
  const invalid = await fetch(`${baseUrl}/api/maintenance`, {
    method: "POST",
    headers,
    body: JSON.stringify({ minutes: 0 }),
  });
  assert.equal(invalid.status, 400);

  const started = await fetch(`${baseUrl}/api/maintenance`, {
    method: "POST",
    headers,
    body: JSON.stringify({ minutes: 10, reason: "Server deploy" }),
  });
  assert.equal(started.status, 201);

  const during = await (await fetch(`${baseUrl}/api/status`)).json();
  assert.equal(during.status, "maintenance");
  assert.equal(during.maintenance.reason, "Server deploy");
  assert.equal(during.groups[1].monitors[0].status, "maintenance");

  const ended = await fetch(`${baseUrl}/api/maintenance`, {
    method: "DELETE",
    headers,
  });
  assert.equal((await ended.json()).ended, 1);
  const afterwards = await (await fetch(`${baseUrl}/api/status`)).json();
  assert.equal(afterwards.maintenance, null);
});

test("health is ok after a recent check and unknown paths 404", async () => {
  assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/nope`)).status, 404);
  assert.equal(
    (await fetch(`${baseUrl}/api/status`, { method: "POST" })).status,
    405,
  );
});

test("incidents need the token, show on status and move through updates", async () => {
  const headers = { Authorization: `Bearer ${ADMIN_TOKEN}` };
  const anonymous = await fetch(`${baseUrl}/api/incidents`, {
    method: "POST",
    body: JSON.stringify({ title: "x" }),
  });
  assert.equal(anonymous.status, 401);

  const invalid = await fetch(`${baseUrl}/api/incidents`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "Slow messages", impact: "huge" }),
  });
  assert.equal(invalid.status, 400);

  const created = await fetch(`${baseUrl}/api/incidents`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      title: "Slow messages",
      impact: "major",
      status: "investigating",
      body: "Messages take a while to send.",
      monitorIds: ["api", "not-a-monitor"],
      authorId: "123456789",
    }),
  });
  assert.equal(created.status, 201);
  const incident = await created.json();
  assert.deepEqual(incident.monitorIds, ["api"]);
  assert.equal(incident.authorId, undefined);

  const during = await (await fetch(`${baseUrl}/api/status`)).json();
  assert.equal(during.status, "outage");
  assert.equal(during.incidents[0].title, "Slow messages");

  const resolved = await fetch(
    `${baseUrl}/api/incidents/${incident.id}/updates`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ status: "resolved", body: "Fixed." }),
    },
  );
  assert.equal(resolved.status, 201);
  const resolvedIncident = await resolved.json();
  assert.equal(resolvedIncident.updates.length, 2);
  assert.equal(resolvedIncident.updates[0].body, "Fixed.");
  assert.notEqual(resolvedIncident.resolvedAt, null);

  const afterwards = await (await fetch(`${baseUrl}/api/status`)).json();
  assert.equal(afterwards.incidents.length, 0);
  const history = await (await fetch(`${baseUrl}/api/incidents`)).json();
  assert.equal(history.incidents[0].status, "resolved");

  const missing = await fetch(`${baseUrl}/api/incidents/9999/updates`, {
    method: "POST",
    headers,
    body: JSON.stringify({ status: "monitoring", body: "?" }),
  });
  assert.equal(missing.status, 404);

  const deleted = await fetch(`${baseUrl}/api/incidents/${incident.id}`, {
    method: "DELETE",
    headers,
  });
  assert.equal(deleted.status, 204);
  const empty = await (await fetch(`${baseUrl}/api/incidents`)).json();
  assert.equal(empty.incidents.length, 0);
});
