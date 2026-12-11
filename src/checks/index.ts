import type { CheckResult, Monitor } from "../types.ts";
import { checkCertificates } from "./certificate.ts";
import { checkHttp } from "./http.ts";
import { checkWebSocket } from "./websocket.ts";

export const runCheck = (monitor: Monitor): Promise<CheckResult> => {
  switch (monitor.kind) {
    case "http":
      return checkHttp(monitor);
    case "websocket":
      return checkWebSocket(monitor);
    case "certificate":
      return checkCertificates(monitor);
  }
};
