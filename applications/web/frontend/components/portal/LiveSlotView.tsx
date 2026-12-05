"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Radio, RefreshCw, ScanLine, X } from "lucide-react";
import { DEMO_CAMERA_FEED } from "@/components/portal/CameraFeed";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuery } from "@/lib/api/use-query";
import { formatDateTime } from "@/lib/format/datetime";
import {
  agoText,
  boxPercent,
  compareSlotLabels,
  lastReadAt,
  liveSlotState,
  liveSummary,
  videoPosition,
  type LiveSlotState,
} from "@/lib/spaces/live-view";
import { parkingSpacesRepository, spaceKeys } from "@/lib/spaces/repository";
import type { CameraDetail, CameraSlot, LiveSlotRead, PlateCheck, SpaceCameras } from "@/lib/spaces/types";
import { useLiveCameras } from "@/lib/spaces/use-live-cameras";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

/** How often the slot readings are fetched again while the view is open. */
const POLL_MS = 20_000;
/** Re-seek the player when it drifts this far from the shared clock. */
const MAX_DRIFT_S = 2;

const BOX_TONE: Record<LiveSlotState, string> = {
  occupied: "border-red-500",
  free: "border-emerald-400",
  unknown: "border-dashed border-slate-300/80",
  off: "border-dashed border-slate-400/70",
};

const TAG_TONE: Record<LiveSlotState, string> = {
  occupied: "bg-red-600/90",
  free: "bg-emerald-600/90",
  unknown: "bg-slate-600/90",
  off: "bg-slate-700/90",
};

const STATE_TEXT: Record<LiveSlotState, string> = {
  occupied: "occupied",
  free: "free",
  unknown: "not read yet",
  off: "switched off",
};

const STATE_TONE: Record<LiveSlotState, string> = {
  occupied: "text-red-600 dark:text-red-400",
  free: "text-emerald-600 dark:text-emerald-400",
  unknown: "text-muted-foreground",
  off: "text-muted-foreground",
};

const PLATE_CHECK: Record<PlateCheck, { text: string; variant: "success" | "destructive" | "warning" | "secondary" }> = {
  match: { text: "Booked car", variant: "success" },
  mismatch: { text: "Wrong car", variant: "destructive" },
  no_booking: { text: "No booking", variant: "warning" },
  unknown: { text: "Unchecked", variant: "secondary" },
};

function boxTag(slot: CameraSlot, state: LiveSlotState, live?: LiveSlotRead): string {
  const plate = live ? live.live.plate_text : slot.plate_text;
  if (state === "occupied") return `slot ${slot.slot_label}: ${plate || "occupied"}`;
  if (state === "free") return `slot ${slot.slot_label}: FREE`;
  return `slot ${slot.slot_label}`;
}

const percent = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? `${Math.round(value * 100)}%` : null;

/**
 * Plays a camera's footage on the shared clock and draws the AI's latest reading
 * of every slot on it (red = occupied with its plate, green = free), with a
 * Slot / Status / Plate table beside it. Readings come from GET /spaces/:id/cameras,
 * which the server's AI job refreshes every few minutes.
 */
export function LiveSlotView({
  spaceId,
  spaceName,
  cameraId,
  onClose,
}: {
  spaceId: string;
  spaceName: string;
  cameraId: string;
  onClose?: () => void;
}) {
  const now = useNow();
  const query = useQuery<SpaceCameras>(
    spaceKeys.cameras(spaceId),
    () => parkingSpacesRepository.cameras(spaceId),
    { staleMs: POLL_MS / 2, pollMs: POLL_MS },
  );
  const camera: CameraDetail | undefined = query.data?.cameras.find((c) => c.id === cameraId);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  // the camera's live stream when it has one
  const stream = camera?.playback_url && camera.playback_url !== failedUrl ? camera.playback_url : null;
  // otherwise the server's footage, unless it would not play (then the bundled demo clip)
  const video = !stream && camera?.video && camera.video.url !== failedUrl ? camera.video : null;
  const src = video?.url ?? DEMO_CAMERA_FEED.src;

  // live AI reads, only while switched on
  const [liveOn, setLiveOn] = useState(false);
  const live = useLiveCameras(spaceId, liveOn);
  const liveRead = liveOn ? live.reads[cameraId] : undefined;
  const liveError = liveOn ? (live.errors[cameraId] ?? live.error) : null;
  const liveBySlot = new Map((liveRead?.slots ?? []).map((s) => [s.slot_id, s]));
  const stateOf = (slot: CameraSlot): LiveSlotState => {
    const read = liveBySlot.get(slot.id);
    if (!read || slot.status !== "active") return liveSlotState(slot);
    return read.live.occupied ? "occupied" : "free";
  };

  const player = useRef<HTMLVideoElement>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);

  // play the live stream: natively where the browser can, otherwise with hls.js
  useEffect(() => {
    const el = player.current;
    if (!el || !stream) return;
    if (el.canPlayType("application/vnd.apple.mpegurl")) {
      el.src = stream;
      return;
    }
    let hls: { destroy(): void } | null = null;
    let cancelled = false;
    void import("hls.js").then(({ default: Hls }) => {
      if (cancelled || !Hls.isSupported()) return;
      const h = new Hls({ liveSyncDurationCount: 2 });
      h.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) setFailedUrl(stream);
      });
      h.loadSource(stream);
      h.attachMedia(el);
      hls = h;
    });
    return () => {
      cancelled = true;
      hls?.destroy();
    };
  }, [stream]);

  // keep the player on the shared clock, so it shows what the AI is reading
  useEffect(() => {
    const el = player.current;
    if (!el || !video) return;
    const sync = () => {
      const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : video.duration_s;
      const target = videoPosition(video, Date.now(), duration);
      if (Math.abs(el.currentTime - target) > MAX_DRIFT_S) el.currentTime = target;
    };
    el.addEventListener("loadedmetadata", sync);
    if (el.readyState >= 1) sync();
    const timer = setInterval(sync, 10_000);
    return () => {
      el.removeEventListener("loadedmetadata", sync);
      clearInterval(timer);
    };
  }, [video]);

  const frameWidth = camera?.frame_width || natural?.width || 1920;
  const frameHeight = camera?.frame_height || natural?.height || 1080;
  const slots = [...(camera?.slots ?? [])].sort((a, b) => compareSlotLabels(a.slot_label, b.slot_label));
  const summary = liveOn && liveRead
    ? slots.reduce(
      (c, slot) => ({ ...c, [stateOf(slot)]: c[stateOf(slot)] + 1 }),
      { total: slots.length, occupied: 0, free: 0, unknown: 0, off: 0 },
    )
    : liveSummary(slots);
  const readAt = lastReadAt(slots);
  const title = camera?.label || spaceName;

  return (
    <section aria-label={`Live slot view: ${title}`} className="overflow-hidden rounded-2xl border border-brand/35 bg-card">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand/12 text-teal-600 dark:text-brand">
          <ScanLine className="size-[18px]" />
        </span>
        <div className="min-w-[12rem] flex-1">
          <h2 className="truncate text-base font-extrabold tracking-tight">Live slot view · {title}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {spaceName}
            {camera && (
              <>
                {" · "}
                {summary.occupied} occupied · {summary.free} free
                {summary.unknown > 0 && ` · ${summary.unknown} not read yet`}
              </>
            )}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-xs text-muted-foreground" title={readAt ? formatDateTime(readAt) : undefined}>
            {liveOn
              ? liveRead
                ? `Live AI read ${agoText(liveRead.read_at, now) ?? formatDateTime(liveRead.read_at)}`
                : liveError ?? "Starting live AI…"
              : readAt ? `AI read ${agoText(readAt, now) ?? formatDateTime(readAt)}` : camera ? "No AI reading yet" : null}
          </span>
          <Button
            variant={liveOn ? "default" : "outline"}
            size="sm"
            aria-pressed={liveOn}
            onClick={() => setLiveOn((on) => !on)}
          >
            <Radio className={cn("size-3.5", liveOn && "animate-pulse")} />
            Live AI
          </Button>
          <Button variant="outline" size="sm" onClick={() => void query.reload()} disabled={query.loading}>
            <RefreshCw className={cn("size-3.5", query.loading && "animate-spin")} />
            Refresh
          </Button>
          {onClose && (
            <button
              type="button"
              aria-label="Close live slot view"
              onClick={onClose}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </header>

      {query.error && !camera && (
        <Alert variant="destructive" className="m-4">
          <AlertDescription>{query.error}</AlertDescription>
        </Alert>
      )}

      {query.loading && !camera ? (
        <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_300px]">
          <Skeleton className="aspect-video w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      ) : !camera ? (
        !query.error && <p className="p-4 text-sm text-muted-foreground">This camera was not found on the lot.</p>
      ) : (
        <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_300px]">
          {/* footage with the slot boxes */}
          <div
            className="relative w-full overflow-hidden rounded-xl bg-[#0b1322]"
            style={{ aspectRatio: `${frameWidth} / ${frameHeight}` }}
          >
            <video
              ref={player}
              key={stream ?? src}
              src={stream ? undefined : src}
              poster={video || stream ? undefined : DEMO_CAMERA_FEED.poster}
              autoPlay
              muted
              loop
              playsInline
              disablePictureInPicture
              aria-label={`Camera footage: ${title}`}
              onError={() => {
                if (stream) setFailedUrl(stream);
                else if (video) setFailedUrl(video.url);
              }}
              onLoadedMetadata={(e) =>
                setNatural({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })
              }
              className="absolute inset-0 size-full object-fill"
            />
            {slots.map((slot) => {
              const box = boxPercent(slot.bbox, frameWidth, frameHeight);
              if (!box) return null;
              const state = stateOf(slot);
              const read = liveBySlot.get(slot.id);
              return (
                <div
                  key={slot.id}
                  className={cn(
                    "absolute rounded-[3px] border-2 transition-colors duration-500",
                    BOX_TONE[state],
                    read?.differs && "ring-2 ring-amber-400 ring-offset-1 ring-offset-black/40",
                  )}
                  style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` }}
                >
                  <span className={cn("absolute left-[-2px] max-w-[calc(100%+40px)]", box.top < 6 ? "top-0" : "bottom-full mb-0.5", " truncate rounded-sm px-1.5 py-px text-[10px] font-bold leading-4 text-white sm:text-[11px]", TAG_TONE[state])}>
                    {boxTag(slot, state, read)}
                  </span>
                </div>
              );
            })}
            <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-md bg-red-600/90 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-white shadow-sm">
              <span className="size-1.5 animate-pulse rounded-full bg-white" />
              Live
            </span>
            {query.loading && (
              <Loader2 className="absolute bottom-3 right-3 size-4 animate-spin text-white/80" aria-label="Refreshing" />
            )}
          </div>

          {/* Slot / Status / Plate */}
          <div className="min-w-0">
            {slots.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                No slots are drawn on this camera yet. Draw them in the lot&apos;s setup to see each slot here.
              </p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs font-bold text-muted-foreground">
                    <th scope="col" className="py-2 pr-2">Slot</th>
                    <th scope="col" className="py-2 pr-2">Status</th>
                    <th scope="col" className="py-2">Plate</th>
                  </tr>
                </thead>
                <tbody>
                  {slots.map((slot) => {
                    const state = stateOf(slot);
                    const read = liveBySlot.get(slot.id);
                    const confidence = percent(read ? read.live.confidence : slot.confidence_score);
                    const plateConfidence = read ? null : percent(slot.plate_confidence);
                    const plateText = read ? read.live.plate_text : slot.plate_text;
                    const plateCheck = read ? read.live.plate_check : slot.plate_check;
                    const check = plateCheck ? PLATE_CHECK[plateCheck] : null;
                    return (
                      <tr key={slot.id} className="border-b border-border/70 align-top last:border-0">
                        <td className="py-2.5 pr-2 font-semibold">{slot.slot_label}</td>
                        <td className="py-2.5 pr-2">
                          <span className={cn("font-semibold", STATE_TONE[state])}>{STATE_TEXT[state]}</span>
                          {confidence && (state === "occupied" || state === "free") && (
                            <span className="block text-xs text-muted-foreground">{confidence} sure</span>
                          )}
                          {read && (
                            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                              saved: {read.saved.occupied ? "occupied" : "free"}
                              {read.differs && <Badge variant="warning">Differs</Badge>}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5">
                          {state === "occupied" && plateText ? (
                            <>
                              <span className="block font-medium leading-snug">{plateText}</span>
                              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                                {check && <Badge variant={check.variant}>{check.text}</Badge>}
                                {plateConfidence && (
                                  <span className="text-xs text-muted-foreground">{plateConfidence} read</span>
                                )}
                              </span>
                            </>
                          ) : state === "occupied" ? (
                            <span className="text-muted-foreground">Plate not read</span>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              {liveOn
                ? "Live AI reads the camera now and shows it next to the saved reading; slots marked Differs changed since the last save."
                : stream
                ? "The footage is the camera's live stream. The server reads every slot every few minutes; switch on Live AI to read it now."
                : failedUrl && !video
                ? "The server's footage would not load, so a demo recording is shown; the slot readings are still the server's."
                : video
                ? "The footage plays on the same clock the AI reads. The server reads every slot every few minutes, so a car that just arrived or left can take a few minutes to show."
                : camera.frame_uploaded_at
                  ? `Readings come from the camera's last uploaded picture (${formatDateTime(camera.frame_uploaded_at)}); the footage is a demo recording.`
                  : "The server has no footage for this camera yet; the footage shown is a demo recording."}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
