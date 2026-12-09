"use client";

import type { ReactNode } from "react";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

/**
 * Stand-in for a camera's live view. The API has no video stream yet (and
 * browsers can't play RTSP), so every camera plays the same looping recording
 * from a real parking garage. When the API serves a playable stream, pass its
 * URL as `src`.
 */
export const DEMO_CAMERA_FEED = {
  src: "/demo/camera-feed.mp4",
  poster: "/demo/camera-feed.jpg",
} as const;

const pad = (n: number) => String(n).padStart(2, "0");

/** CCTV-style burned-in time: 24-11-2026 21:30:05 */
function cctvTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** A muted, looping camera view with a LIVE badge and clock; `children` overlay it. */
export function CameraFeed({
  label,
  src = DEMO_CAMERA_FEED.src,
  poster = DEMO_CAMERA_FEED.poster,
  className,
  children,
}: {
  label: string;
  src?: string;
  poster?: string;
  className?: string;
  children?: ReactNode;
}) {
  const now = useNow();
  return (
    <div className={cn("relative overflow-hidden bg-[#0b1322]", className)}>
      <video
        src={src}
        poster={poster}
        autoPlay
        muted
        loop
        playsInline
        disablePictureInPicture
        aria-label={`Camera view: ${label}`}
        className="absolute inset-0 size-full object-cover"
      />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/55 to-transparent" />
      <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-md bg-red-600/90 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-white shadow-sm">
        <span className="size-1.5 animate-pulse rounded-full bg-white" />
        Live
      </span>
      {now > 0 && (
        <time
          dateTime={new Date(now).toISOString()}
          className="absolute right-3 top-3 font-mono text-[11px] tabular-nums text-white/90 [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]"
        >
          {cctvTime(now)}
        </time>
      )}
      {children}
    </div>
  );
}
