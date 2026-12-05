"""Camera streams: the newest frame of a camera, whatever its source.

demo://<name> plays the demo video as a live camera on the shared clock. An HLS address
(https://.../index.m3u8) or rtsp://... is a live camera: a background thread keeps reading it and
holds the newest frame. Callers only ask for the newest frame, so a camera's source can change
without changing anything else.
"""

import threading
import time
from collections import deque
from urllib.parse import urlparse

import cv2
from PIL import Image

import video_source
from config import DEMO_STREAMS, STREAM_HOSTS

STALE_S = 10        # a live frame older than this counts as no picture
FIRST_FRAME_S = 20  # how long a new stream may take to give its first live frame
RECONNECT_S = 5     # wait before opening a dropped stream again
LIVE_WINDOW = 5     # frames that must arrive at the stream's pace before it counts as live


class DemoStream:
    """The demo video as a live camera, shifted by offset_s seconds."""

    def __init__(self, offset_s: float):
        self.offset_s = offset_s

    def latest(self) -> tuple[Image.Image, float | None]:
        duration = video_source.info()["duration_s"]
        at = (video_source.position(duration) + self.offset_s) % duration
        return video_source.frame_at(at)


class LiveStream:
    """A live camera stream, read without pause in its own thread."""

    def __init__(self, url: str):
        self.url = url
        self._frame = None
        self._at = 0.0
        self._lock = threading.Lock()
        self._first = threading.Event()
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        while True:
            cap = cv2.VideoCapture(self.url)
            # a stream opens with a few seconds of buffered video that arrives at once; frames
            # count as live once the last few came at the stream's own pace
            interval = 1 / (cap.get(cv2.CAP_PROP_FPS) or 25)
            recent = deque(maxlen=LIVE_WINDOW + 1)
            live = False
            while cap.isOpened():
                ok, frame = cap.read()
                if not ok:
                    break
                now = time.time()
                recent.append(now)
                live = live or (len(recent) > LIVE_WINDOW and now - recent[0] > 0.8 * LIVE_WINDOW * interval)
                if not live:
                    continue
                with self._lock:
                    self._frame, self._at = frame, now
                self._first.set()
            cap.release()
            time.sleep(RECONNECT_S)

    def latest(self) -> tuple[Image.Image, float | None]:
        self._first.wait(FIRST_FRAME_S)
        with self._lock:
            frame, at = self._frame, self._at
        if frame is None or time.time() - at > STALE_S:
            raise RuntimeError("no picture from the camera")
        return Image.fromarray(frame[:, :, ::-1]), None


_streams: dict[str, DemoStream | LiveStream] = {}
_streams_lock = threading.Lock()


def open_stream(url: str) -> DemoStream | LiveStream:
    """The stream for a camera address; ValueError if the address is not allowed."""
    parsed = urlparse(url)
    with _streams_lock:
        if url in _streams:
            return _streams[url]
        if parsed.scheme == "demo" and parsed.netloc in DEMO_STREAMS:
            stream = DemoStream(DEMO_STREAMS[parsed.netloc])
        elif parsed.scheme in ("https", "http", "rtsp", "rtsps") and parsed.hostname in STREAM_HOSTS:
            stream = LiveStream(url)
        else:
            raise ValueError("camera address not allowed")
        _streams[url] = stream
        return stream
