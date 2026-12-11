export type MonitorGroup = "core" | "media" | "other";

export type MonitorStatus = "up" | "down";

export interface HttpExpectation {
  jsonField?: string;
  jsonEquals?: string;
  keyword?: string;
}

interface MonitorBase {
  id: string;
  name: string;
  group: MonitorGroup;
  intervalMs?: number;
}

export interface HttpMonitor extends MonitorBase {
  kind: "http";
  url: string;
  expect?: HttpExpectation;
}

export interface WebSocketMonitor extends MonitorBase {
  kind: "websocket";
  url: string;
}

export interface CertificateMonitor extends MonitorBase {
  kind: "certificate";
  hosts: string[];
  minimumDaysLeft: number;
}

export type Monitor = HttpMonitor | WebSocketMonitor | CertificateMonitor;

export interface CheckResult {
  ok: boolean;
  latencyMs: number;
  message: string | null;
}
