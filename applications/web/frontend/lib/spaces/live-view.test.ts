import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  agoText,
  boxPercent,
  compareSlotLabels,
  lastReadAt,
  liveSlotState,
  liveSummary,
  videoPosition,
} from "./live-view.ts";

const VIDEO = { duration_s: 1200, clock_start: "2026-01-01T00:00:00Z" };
const START = Date.parse(VIDEO.clock_start);

describe("videoPosition", () => {
  it("is the time since clock_start, wrapped by the video length", () => {
    assert.equal(videoPosition(VIDEO, START + 90_000), 90);
    assert.equal(videoPosition(VIDEO, START + 1_290_000), 90);
  });

  it("stays positive before clock_start", () => {
    assert.equal(videoPosition(VIDEO, START - 60_000), 1140);
  });

  it("uses the player's own duration when given", () => {
    assert.equal(videoPosition(VIDEO, START + 700_000, 600), 100);
  });

  it("is 0 for a bad clock or length", () => {
    assert.equal(videoPosition({ duration_s: 0, clock_start: VIDEO.clock_start }, START + 5_000), 0);
    assert.equal(videoPosition({ duration_s: 60, clock_start: "not a date" }, START + 5_000), 0);
  });
});

describe("boxPercent", () => {
  it("turns frame pixels into percentages", () => {
    assert.deepEqual(boxPercent({ x: 192, y: 108, width: 960, height: 540 }, 1920, 1080), {
      left: 10,
      top: 10,
      width: 50,
      height: 50,
    });
  });

  it("clips a box that runs past the frame", () => {
    assert.deepEqual(boxPercent({ x: 1800, y: 0, width: 400, height: 1080 }, 2000, 1080), {
      left: 90,
      top: 0,
      width: 10,
      height: 100,
    });
  });

  it("is null without a box or frame size", () => {
    assert.equal(boxPercent(null, 1920, 1080), null);
    assert.equal(boxPercent({ x: 0, y: 0, width: 10, height: 10 }, null, 1080), null);
    assert.equal(boxPercent({ x: 0, y: 0, width: 0, height: 10 }, 1920, 1080), null);
  });
});

describe("liveSlotState / liveSummary", () => {
  const read = "2026-12-04T10:00:00.000Z";
  const slots = [
    { status: "active" as const, occupied: true, last_updated: read },
    { status: "active" as const, occupied: false, last_updated: read },
    { status: "active" as const, occupied: false, last_updated: null },
    { status: "maintenance" as const, occupied: true, last_updated: read },
  ];

  it("reads each slot", () => {
    assert.deepEqual(slots.map(liveSlotState), ["occupied", "free", "unknown", "off"]);
  });

  it("counts them", () => {
    assert.deepEqual(liveSummary(slots), { total: 4, occupied: 1, free: 1, unknown: 1, off: 1 });
  });
});

describe("lastReadAt", () => {
  it("is the newest read, ignoring empty ones", () => {
    assert.equal(
      lastReadAt([
        { last_updated: "2026-12-04T09:55:00.000Z" },
        { last_updated: null },
        { last_updated: "2026-12-04T10:00:00.000Z" },
      ]),
      "2026-12-04T10:00:00.000Z",
    );
    assert.equal(lastReadAt([{ last_updated: null }]), null);
  });
});

describe("compareSlotLabels", () => {
  it("orders numbers naturally", () => {
    assert.deepEqual(["10", "2", "A-10", "A-2", "1"].sort(compareSlotLabels), ["1", "2", "10", "A-2", "A-10"]);
  });
});

describe("agoText", () => {
  const now = Date.parse("2026-12-04T10:00:00.000Z");
  it("says how long ago", () => {
    assert.equal(agoText("2026-12-04T09:59:55.000Z", now), "just now");
    assert.equal(agoText("2026-12-04T09:59:15.000Z", now), "45 s ago");
    assert.equal(agoText("2026-12-04T09:57:00.000Z", now), "3 min ago");
    assert.equal(agoText("2026-12-04T08:00:00.000Z", now), "2 h ago");
    assert.equal(agoText(null, now), null);
    assert.equal(agoText("2026-12-04T09:57:00.000Z", 0), null);
  });
});
