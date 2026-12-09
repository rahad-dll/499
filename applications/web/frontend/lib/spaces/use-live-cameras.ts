"use client";

import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api/client";
import { authRepository } from "@/lib/auth/repository";
import { parseSse } from "./sse";
import type { LiveCameraRead } from "./types";

/** Wait this long before reconnecting. */
const RECONNECT_MS = 3_000;

export interface LiveCameras {
  /** latest read per camera */
  reads: Record<string, LiveCameraRead>;
  /** latest error per camera */
  errors: Record<string, string>;
  connected: boolean;
  error: string | null;
}

/** Follow a lot's live camera reads; use fetch to send the token and reconnect on drop. */
export function useLiveCameras(spaceId: string, enabled: boolean): LiveCameras {
  const [state, setState] = useState<LiveCameras>({ reads: {}, errors: {}, connected: false, error: null });

  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;

    const connect = async () => {
      try {
        const token = await authRepository.getAccessToken();
        if (!token) throw new Error("Your session has expired. Please log in again.");
        const res = await fetch(`${API_URL}/spaces/${encodeURIComponent(spaceId)}/cameras/live`, {
          headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
          signal: stop.signal,
        });
        if (!res.ok || !res.body) throw new Error(res.status === 403 ? "You cannot watch this lot." : `Live view unavailable (${res.status})`);
        setState((s) => ({ ...s, connected: true, error: null }));

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const parsed = parseSse(buffer + decoder.decode(value, { stream: true }));
          buffer = parsed.rest;
          for (const event of parsed.events) {
            const data = JSON.parse(event.data) as LiveCameraRead & { error?: string };
            if (event.type === "camera") {
              setState((s) => ({ ...s, reads: { ...s.reads, [data.camera_id]: data } }));
            } else if (event.type === "camera-error") {
              setState((s) => ({ ...s, errors: { ...s.errors, [data.camera_id]: data.error ?? "read failed" } }));
            }
          }
        }
        throw new Error("Live view disconnected");
      } catch (e) {
        if (stop.signal.aborted) return;
        setState((s) => ({ ...s, connected: false, error: e instanceof Error ? e.message : "Live view unavailable" }));
        retry = setTimeout(() => void connect(), RECONNECT_MS);
      }
    };

    void connect();
    return () => {
      stop.abort();
      clearTimeout(retry);
      setState({ reads: {}, errors: {}, connected: false, error: null });
    };
  }, [spaceId, enabled]);

  return state;
}
