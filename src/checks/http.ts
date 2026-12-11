import { config } from "../Config.ts";
import type { CheckResult, HttpMonitor } from "../types.ts";

const readField = (body: unknown, field: string) =>
  body !== null && typeof body === "object"
    ? (body as Record<string, unknown>)[field]
    : undefined;

const verify = (monitor: HttpMonitor, text: string): string | null => {
  const expect = monitor.expect;
  if (!expect) return null;

  if (expect.keyword && !text.includes(expect.keyword))
    return `keyword "${expect.keyword}" not found`;

  if (expect.jsonField) {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return "response is not JSON";
    }
    const value = readField(body, expect.jsonField);
    if (value === undefined || value === null)
      return `missing field "${expect.jsonField}"`;
    if (expect.jsonEquals !== undefined && String(value) !== expect.jsonEquals)
      return `${expect.jsonField} is "${String(value)}", expected "${expect.jsonEquals}"`;
  }

  return null;
};

export const checkHttp = async (monitor: HttpMonitor): Promise<CheckResult> => {
  const started = performance.now();
  try {
    const response = await fetch(monitor.url, {
      headers: { "User-Agent": config.userAgent, "Cache-Control": "no-cache" },
      signal: AbortSignal.timeout(config.requestTimeoutMs),
      redirect: "follow",
    });
    const text = await response.text();
    const latencyMs = Math.round(performance.now() - started);

    if (!response.ok)
      return { ok: false, latencyMs, message: `HTTP ${response.status}` };

    const failure = verify(monitor, text);
    return { ok: failure === null, latencyMs, message: failure };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      message: error instanceof Error ? error.message : String(error),
    };
  }
};
