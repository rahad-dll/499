# Camera Stream Service

Publishes the demo parking video as live cameras over HLS. The AI service reads the cameras from
here and the web app plays them.

## Cameras

| Camera | HLS address |
|---|---|
| cam1 | `/cam1/index.m3u8` |
| cam2 | `/cam2/index.m3u8` (starts 10 minutes into the video) |

## Build and run

```bash
docker build --build-arg VIDEO_URL=<demo video address> -t camera-stream .
docker run -p 10000:10000 camera-stream
```

Open `http://localhost:10000/cam1/` to watch a camera.

## Configuration

| Setting | Where | Value |
|---|---|---|
| `VIDEO_URL` | build argument | address of the demo video |
| `STREAM_HOSTS` | AI service environment | host name of this service |

## Real cameras

Replace a camera's `runOnInit` in `mediamtx.yml` with the camera's own address:

```yaml
paths:
  gate1:
    source: rtsp://<camera address>
```

The AI service and the web app keep using the HLS address, so nothing else changes.
