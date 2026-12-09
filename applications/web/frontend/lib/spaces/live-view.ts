import type { CameraSlot, CameraVideo, SlotBoundingBox } from "./types";

/** What the live view shows for one slot. */
export type LiveSlotState = "occupied" | "free" | "unknown" | "off";

/**
 * Seconds into the shared demo video at `nowMs`: (now - clock_start) mod duration.
 * Every viewer and the server's AI read the same moment. 0 when the clock is unusable.
 */
export function videoPosition(video: Pick<CameraVideo, "duration_s" | "clock_start">, nowMs: number, durationS = video.duration_s): number {
  const start = Date.parse(video.clock_start);
  if (!Number.isFinite(start) || !(durationS > 0)) return 0;
  const seconds = (nowMs - start) / 1000;
  return ((seconds % durationS) + durationS) % durationS;
}

/** A slot box as percentages of the frame, for absolutely positioned overlays; null when it can't be placed. */
export function boxPercent(
  bbox: SlotBoundingBox | null | undefined,
  frameWidth: number | null | undefined,
  frameHeight: number | null | undefined,
): { left: number; top: number; width: number; height: number } | null {
  if (!bbox || !frameWidth || !frameHeight || frameWidth <= 0 || frameHeight <= 0) return null;
  const clamp = (n: number) => Math.min(100, Math.max(0, n));
  const left = clamp((bbox.x / frameWidth) * 100);
  const top = clamp((bbox.y / frameHeight) * 100);
  const width = clamp(((bbox.x + bbox.width) / frameWidth) * 100) - left;
  const height = clamp(((bbox.y + bbox.height) / frameHeight) * 100) - top;
  if (width <= 0 || height <= 0) return null;
  return { left, top, width, height };
}

/** occupied / free once the AI has read the slot; "off" for slots the owner switched off. */
export function liveSlotState(slot: Pick<CameraSlot, "status" | "occupied" | "last_updated">): LiveSlotState {
  if (slot.status !== "active") return "off";
  if (!slot.last_updated) return "unknown";
  return slot.occupied ? "occupied" : "free";
}

/** Counts for the live view's header. */
export function liveSummary(slots: Pick<CameraSlot, "status" | "occupied" | "last_updated">[]) {
  const counts = { total: slots.length, occupied: 0, free: 0, unknown: 0, off: 0 };
  for (const slot of slots) counts[liveSlotState(slot)] += 1;
  return counts;
}

/** The newest AI read time among the slots (ISO), or null when none was read. */
export function lastReadAt(slots: Pick<CameraSlot, "last_updated">[]): string | null {
  let newest: string | null = null;
  let newestMs = -Infinity;
  for (const slot of slots) {
    const ms = slot.last_updated ? Date.parse(slot.last_updated) : NaN;
    if (Number.isFinite(ms) && ms > newestMs) {
      newestMs = ms;
      newest = slot.last_updated;
    }
  }
  return newest;
}

/** Natural-language order: slot "2" before "10", "A-2" before "A-10". */
export function compareSlotLabels(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/** "just now", "45 s ago", "3 min ago", "2 h ago" */
export function agoText(iso: string | null | undefined, nowMs: number): string | null {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms) || !nowMs) return null;
  const seconds = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}
