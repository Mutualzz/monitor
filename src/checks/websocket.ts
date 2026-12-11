import WebSocket from "ws";
import { config } from "../Config.ts";
import type { CheckResult, WebSocketMonitor } from "../types.ts";

const HELLO_OPCODE = 6;

export const checkWebSocket = (
  monitor: WebSocketMonitor,
): Promise<CheckResult> =>
  new Promise((resolve) => {
    const started = performance.now();
    let settled = false;
    const socket = new WebSocket(monitor.url, {
      headers: { "User-Agent": config.userAgent },
      handshakeTimeout: config.requestTimeoutMs,
    });

    const finish = (ok: boolean, message: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok,
        latencyMs: Math.round(performance.now() - started),
        message,
      });
      if (socket.readyState === WebSocket.OPEN) socket.close(1000);
      else socket.terminate();
    };

    const timer = setTimeout(
      () => finish(false, "no hello before timeout"),
      config.requestTimeoutMs,
    );

    socket.on("message", (data) => {
      try {
        const payload = JSON.parse(String(data)) as { op?: number };
        if (payload.op === HELLO_OPCODE) finish(true, null);
        else finish(false, `first message was op ${payload.op}`);
      } catch {
        finish(false, "first message is not JSON");
      }
    });
    socket.on("close", (code) => finish(false, `closed with ${code}`));
    socket.on("error", (error) => finish(false, error.message));
  });
