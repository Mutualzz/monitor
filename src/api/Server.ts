import { timingSafeEqual } from "crypto";
import http, { type IncomingMessage, type ServerResponse } from "http";
import { config } from "../Config.ts";
import { logger } from "../Logger.ts";
import type { Store } from "../Store.ts";
import {
  INCIDENT_IMPACTS,
  INCIDENT_STATUSES,
  type IncidentImpact,
  type IncidentStatus,
  type Monitor,
} from "../types.ts";
import {
  buildHistory,
  buildIncidents,
  buildStatus,
  toPublicIncident,
} from "./publicViews.ts";

const MAX_BODY_BYTES = 4096;
const MAX_MAINTENANCE_MINUTES = 24 * 60;
const HISTORY_DAYS = 90;
const MAX_TITLE_LENGTH = 120;
const MAX_BODY_LENGTH = 2000;
const INCIDENT_PATH = /^\/api\/incidents\/(\d+)$/;
const INCIDENT_UPDATES_PATH = /^\/api\/incidents\/(\d+)\/updates$/;

class RequestError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const sendJson = (
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  headers: Record<string, string> = {},
) => {
  res
    .writeHead(statusCode, {
      "Content-Type": "application/json",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    })
    .end(JSON.stringify(body));
};

const publicHeaders = (maxAgeSeconds: number) => ({
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": `public, max-age=${maxAgeSeconds}`,
});

const readJson = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new RequestError(413, "Body too large");
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    throw new RequestError(400, "Body is not JSON");
  }
};

const readText = (
  body: Record<string, unknown>,
  field: string,
  maxLength: number,
) => {
  const value = body[field];
  if (typeof value !== "string" || !value.trim())
    throw new RequestError(400, `${field} is required`);
  if (value.trim().length > maxLength)
    throw new RequestError(400, `${field} is longer than ${maxLength}`);
  return value.trim();
};

const readChoice = <T extends string>(
  body: Record<string, unknown>,
  field: string,
  choices: readonly T[],
): T => {
  const value = body[field];
  if (typeof value !== "string" || !choices.includes(value as T))
    throw new RequestError(
      400,
      `${field} must be one of ${choices.join(", ")}`,
    );
  return value as T;
};

const readAuthorId = (body: Record<string, unknown>) =>
  typeof body.authorId === "string" && /^\d{1,20}$/.test(body.authorId)
    ? body.authorId
    : null;

const isAdmin = (req: IncomingMessage) => {
  const token = config.adminToken;
  if (!token) return false;
  const header = req.headers.authorization ?? "";
  const expected = Buffer.from(`Bearer ${token}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

export const createApiServer = (store: Store, monitors: Monitor[]) => {
  const handleMaintenance = async (
    req: IncomingMessage,
    res: ServerResponse,
  ) => {
    if (!isAdmin(req)) throw new RequestError(401, "Unauthorized");
    const now = Date.now();

    if (req.method === "DELETE") {
      sendJson(res, 200, { ended: store.endMaintenance(now) });
      return;
    }

    if (req.method !== "POST")
      throw new RequestError(405, "Method not allowed");
    const body = await readJson(req);
    const minutes = Number(body.minutes);
    if (
      !Number.isFinite(minutes) ||
      minutes <= 0 ||
      minutes > MAX_MAINTENANCE_MINUTES
    )
      throw new RequestError(
        400,
        `minutes must be between 1 and ${MAX_MAINTENANCE_MINUTES}`,
      );
    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null;
    const endsAt = now + minutes * 60_000;
    store.startMaintenance(now, endsAt, reason);
    logger.info(
      `Maintenance started for ${minutes} min${reason ? `: ${reason}` : ""}`,
    );
    sendJson(res, 201, { startsAt: now, endsAt, reason });
  };

  const knownMonitorIds = new Set(monitors.map((monitor) => monitor.id));

  const findIncident = (incidentId: number) =>
    store.listIncidents(0).find((incident) => incident.id === incidentId) ??
    null;

  const handleIncidents = async (
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
  ) => {
    if (
      path === "/api/incidents" &&
      (req.method === "GET" || req.method === "HEAD")
    ) {
      sendJson(res, 200, buildIncidents(store, Date.now()), publicHeaders(30));
      return;
    }

    if (!isAdmin(req)) throw new RequestError(401, "Unauthorized");
    const now = Date.now();

    if (path === "/api/incidents") {
      if (req.method !== "POST")
        throw new RequestError(405, "Method not allowed");
      const body = await readJson(req);
      const monitorIds = Array.isArray(body.monitorIds)
        ? body.monitorIds.filter(
            (monitorId): monitorId is string =>
              typeof monitorId === "string" && knownMonitorIds.has(monitorId),
          )
        : [];
      const incidentId = store.createIncident(
        {
          title: readText(body, "title", MAX_TITLE_LENGTH),
          impact: readChoice<IncidentImpact>(body, "impact", INCIDENT_IMPACTS),
          status: readChoice<IncidentStatus>(body, "status", INCIDENT_STATUSES),
          body: readText(body, "body", MAX_BODY_LENGTH),
          monitorIds: [...new Set(monitorIds)],
          authorId: readAuthorId(body),
        },
        now,
      );
      logger.info(`Incident ${incidentId} created`);
      sendJson(res, 201, toPublicIncident(findIncident(incidentId)!));
      return;
    }

    const updatesMatch = INCIDENT_UPDATES_PATH.exec(path);
    if (updatesMatch) {
      if (req.method !== "POST")
        throw new RequestError(405, "Method not allowed");
      const incidentId = Number(updatesMatch[1]);
      const body = await readJson(req);
      const added = store.addIncidentUpdate(
        incidentId,
        {
          status: readChoice<IncidentStatus>(body, "status", INCIDENT_STATUSES),
          body: readText(body, "body", MAX_BODY_LENGTH),
          authorId: readAuthorId(body),
        },
        now,
      );
      if (!added) throw new RequestError(404, "Incident not found");
      sendJson(res, 201, toPublicIncident(findIncident(incidentId)!));
      return;
    }

    const incidentMatch = INCIDENT_PATH.exec(path);
    if (incidentMatch) {
      if (req.method !== "DELETE")
        throw new RequestError(405, "Method not allowed");
      const incidentId = Number(incidentMatch[1]);
      if (!store.deleteIncident(incidentId))
        throw new RequestError(404, "Incident not found");
      logger.info(`Incident ${incidentId} deleted`);
      res.writeHead(204).end();
      return;
    }

    throw new RequestError(404, "Not found");
  };

  const route = async (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").split("?")[0];
    const now = Date.now();

    if (req.method === "OPTIONS") {
      res
        .writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET",
          "Access-Control-Max-Age": "86400",
        })
        .end();
      return;
    }

    if (path === "/api/maintenance") return handleMaintenance(req, res);
    if (path === "/api/incidents" || path.startsWith("/api/incidents/"))
      return handleIncidents(req, res, path);

    if (req.method !== "GET" && req.method !== "HEAD")
      throw new RequestError(405, "Method not allowed");

    if (path === "/api/status") {
      sendJson(res, 200, buildStatus(store, monitors, now), publicHeaders(15));
      return;
    }

    if (path === "/api/history") {
      sendJson(
        res,
        200,
        buildHistory(store, monitors, now, HISTORY_DAYS),
        publicHeaders(300),
      );
      return;
    }

    if (path === "/api/health") {
      const latest = store.latestCheckAt();
      const fresh =
        latest !== null && now - latest < config.checkIntervalMs * 3;
      sendJson(
        res,
        fresh ? 200 : 503,
        { status: fresh ? "ok" : "fail" },
        { "Cache-Control": "no-store" },
      );
      return;
    }

    throw new RequestError(404, "Not found");
  };

  return http.createServer((req, res) => {
    route(req, res).catch((error: unknown) => {
      if (error instanceof RequestError) {
        sendJson(res, error.statusCode, { error: error.message });
        return;
      }
      logger.error("API request failed", error);
      if (!res.headersSent) sendJson(res, 500, { error: "Internal error" });
    });
  });
};
