import assert from "node:assert/strict";
import { test } from "node:test";
import { decideAnnouncement } from "../src/announce.ts";

test("a monitor seen up for the first time is not announced", () => {
  const decision = decideAnnouncement(
    { status: "up", since: 100 },
    null,
    false,
  );
  assert.equal(decision.announce, false);
  assert.equal(decision.announcedStatus, "up");
});

test("a monitor seen down for the first time is announced", () => {
  const decision = decideAnnouncement(
    { status: "down", since: 100 },
    null,
    false,
  );
  assert.equal(decision.announce, true);
  assert.equal(decision.announcedStatus, "down");
});

test("recovery is announced with when it went down", () => {
  const decision = decideAnnouncement(
    { status: "up", since: 500 },
    { announcedStatus: "down", announcedSince: 200 },
    false,
  );
  assert.equal(decision.announce, true);
  assert.equal(decision.downSince, 200);
});

test("nothing is announced during maintenance", () => {
  const decision = decideAnnouncement(
    { status: "down", since: 300 },
    { announcedStatus: "up", announcedSince: 100 },
    true,
  );
  assert.equal(decision.announce, false);
  assert.equal(decision.announcedStatus, "up");
});

test("still down after maintenance ends is announced then", () => {
  const decision = decideAnnouncement(
    { status: "down", since: 300 },
    { announcedStatus: "up", announcedSince: 100 },
    false,
  );
  assert.equal(decision.announce, true);
});

test("an unchanged status is not announced again", () => {
  const decision = decideAnnouncement(
    { status: "down", since: 300 },
    { announcedStatus: "down", announcedSince: 300 },
    false,
  );
  assert.equal(decision.announce, false);
});
