import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSse } from "./sse.ts";

describe("parseSse", () => {
  it("reads complete events and keeps the unfinished end", () => {
    const { events, rest } = parseSse('event: camera\ndata: {"camera_id":"c1"}\n\nevent: camera\ndata: {"cam');
    assert.deepEqual(events, [{ type: "camera", data: '{"camera_id":"c1"}' }]);
    assert.equal(rest, 'event: camera\ndata: {"cam');
  });

  it("joins data lines, ignores comments and defaults the type", () => {
    const { events } = parseSse(": keep alive\n\ndata: a\ndata: b\n\n");
    assert.deepEqual(events, [{ type: "message", data: "a\nb" }]);
  });

  it("accepts CRLF line endings and events split over chunks", () => {
    const first = parseSse("event: camera-error\r\ndata: {}");
    assert.equal(first.events.length, 0);
    const second = parseSse(first.rest + "\r\n\r\n");
    assert.deepEqual(second.events, [{ type: "camera-error", data: "{}" }]);
  });
});
