export type MonitorGroup = "core" | "media" | "other";

export type MonitorStatus = "up" | "down";

export const INCIDENT_STATUSES = [
  "investigating",
  "identified",
  "monitoring",
  "resolved",
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const INCIDENT_IMPACTS = ["minor", "major"] as const;
export type IncidentImpact = (typeof INCIDENT_IMPACTS)[number];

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
