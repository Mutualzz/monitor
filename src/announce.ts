import type { MonitorState } from "./Store.ts";
import type { MonitorStatus } from "./types.ts";

export interface AnnouncementDecision {
  announce: boolean;
  announcedStatus: MonitorStatus | null;
  announcedSince: number | null;
  downSince: number | null;
}

export const decideAnnouncement = (
  state: Pick<MonitorState, "status" | "since">,
  previous: Pick<MonitorState, "announcedStatus" | "announcedSince"> | null,
  inMaintenance: boolean,
): AnnouncementDecision => {
  const announcedStatus = previous?.announcedStatus ?? null;
  const announcedSince = previous?.announcedSince ?? null;
  const keep = {
    announce: false,
    announcedStatus,
    announcedSince,
    downSince: null,
  };

  if (inMaintenance || announcedStatus === state.status) return keep;

  if (announcedStatus === null && state.status === "up")
    return { ...keep, announcedStatus: "up", announcedSince: state.since };

  return {
    announce: true,
    announcedStatus: state.status,
    announcedSince: state.since,
    downSince: state.status === "up" ? announcedSince : null,
  };
};
