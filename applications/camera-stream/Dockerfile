# Camera stream service: publishes a video file as live cameras over HLS.
FROM bluenviron/mediamtx:latest-ffmpeg

# address of the demo video, given at build time
ARG VIDEO_URL
ADD ${VIDEO_URL} /videos/parking-demo.mp4
COPY mediamtx.yml /mediamtx.yml

EXPOSE 10000
