import logging
import os
from contextlib import asynccontextmanager

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware

from config import INFERENCE_BACKEND, PLATE_PRELOAD, VIDEO_PATH
from db.mongodb import connect_db, close_db
from predictor import load_plate_models
from routes.frames import router as frames_router
from routes.inference import router as inference_router
from routes.plates import router as plates_router

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # connect on startup, disconnect on shutdown
    await connect_db()
    if INFERENCE_BACKEND != "onnx":
        # torchvision must be imported on the main thread before model work runs in the background
        import torchvision
    if PLATE_PRELOAD:
        try:
            load_plate_models()
        except Exception as exc:
            logger.warning("Plate models not loaded: %s", exc)
    yield
    await close_db()


app = FastAPI(
    title="CityPulse Inference API",
    description="Parking occupancy and licence plate inference service",
    version="1.0.0",
    lifespan=lifespan,
)

allowed_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(inference_router)
app.include_router(plates_router)
app.include_router(frames_router)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/live", include_in_schema=False)
async def live_view():
    """Page that plays the demo video and draws the slot results on it."""
    return FileResponse(Path(__file__).parent / "static" / "live.html", media_type="text/html")


@app.get("/demo-video.mp4", include_in_schema=False)
async def demo_video():
    """The demo camera video for the apps to play (public, streamed in parts)."""
    if not Path(VIDEO_PATH).exists():
        raise HTTPException(status_code=404, detail="demo video not found")
    return FileResponse(VIDEO_PATH, media_type="video/mp4")
