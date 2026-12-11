import tls from "tls";
import { config } from "../Config.ts";
import type { CertificateMonitor, CheckResult } from "../types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

const daysLeft = (host: string) =>
  new Promise<number>((resolve, reject) => {
    const socket = tls.connect({
      host,
      port: 443,
      servername: host,
      timeout: config.requestTimeoutMs,
    });
    socket.once("secureConnect", () => {
      const certificate = socket.getPeerCertificate();
      socket.end();
      if (!socket.authorized)
        return reject(new Error(String(socket.authorizationError)));
      if (!certificate.valid_to) return reject(new Error("no certificate"));
      resolve(
        Math.floor((Date.parse(certificate.valid_to) - Date.now()) / DAY_MS),
      );
    });
    socket.once("timeout", () => {
      socket.destroy();
      reject(new Error("timed out"));
    });
    socket.once("error", reject);
  });

export const checkCertificates = async (
  monitor: CertificateMonitor,
): Promise<CheckResult> => {
  const started = performance.now();
  const results = await Promise.allSettled(monitor.hosts.map(daysLeft));
  const problems: string[] = [];

  results.forEach((result, index) => {
    const host = monitor.hosts[index];
    if (result.status === "rejected")
      problems.push(
        `${host}: ${String(result.reason?.message ?? result.reason)}`,
      );
    else if (result.value < monitor.minimumDaysLeft)
      problems.push(`${host}: ${result.value} days left`);
  });

  return {
    ok: problems.length === 0,
    latencyMs: Math.round(performance.now() - started),
    message: problems.length > 0 ? problems.join("; ") : null,
  };
};
