import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
ENV_PATH = BASE_DIR / ".env"

# Load local .env when present, keep env vars working too.
if ENV_PATH.exists():
    load_dotenv(ENV_PATH)
else:
    load_dotenv()

# No package installs at runtime.
os.environ.setdefault("YOLO_AUTOINSTALL", "false")

# MongoDB connection — override via env in production
MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
MONGO_DB  = os.getenv("MONGO_DB", "citypulse_ai")

# Shared secret between the upstream service and this inference API.
# The upstream sends it in every request as a Bearer token.
API_TOKEN = os.getenv("AI_API_TOKEN", "change-me-in-production")

# Root folder for all model weights.
# Each task has its own key pointing to a subfolder/filename under MODEL_DIR.
MODEL_DIR = os.getenv("MODEL_DIR", os.path.join(os.path.dirname(__file__), "weights"))

# Model paths, relative to MODEL_DIR, loaded from the env file.
DEFAULT_OCCUPANCY_MODEL = "mobilenetv2/phase2_weights.pth"


def _load_model_paths() -> dict[str, str]:
    occupancy_path = os.getenv("MODEL_PATH_OCCUPANCY", "").strip() or DEFAULT_OCCUPANCY_MODEL
    vps_net_path = os.getenv("MODEL_PATH_VPS_NET", "").strip()

    return {
        "occupancy": occupancy_path,
        "slot-occupancy": vps_net_path or occupancy_path,
    }


MODEL_PATHS = _load_model_paths()
DEFAULT_MODEL = os.getenv("DEFAULT_MODEL", "occupancy")

# Licence plate models, relative to MODEL_DIR: detector finds plates, reader finds characters.
PLATE_DETECTOR_MODEL = os.getenv("MODEL_PATH_PLATE_DETECTOR", "").strip() or "plate-detector-yolo26n/best.pt"
PLATE_READER_MODEL   = os.getenv("MODEL_PATH_PLATE_READER", "").strip() or "plate-reader-layout/best.pt"
PLATE_READER_CLASSES = os.getenv("MODEL_PATH_PLATE_CLASSES", "").strip() or "plate-reader-layout/classes.json"
# boxes below this confidence are dropped (removes weak whole-image boxes on close-ups)
PLATE_MIN_CONFIDENCE = float(os.getenv("PLATE_MIN_CONFIDENCE", 0.4))
# "torch" (default) or "onnx"
INFERENCE_BACKEND = os.getenv("INFERENCE_BACKEND", "torch").strip().lower()
# demo camera video shared by every camera, and when its clock started (position = now - start, looped)
VIDEO_PATH = os.getenv("VIDEO_PATH", "").strip() or str(BASE_DIR / "videos" / "parking-demo.mp4")
VIDEO_CLOCK_START = os.getenv("VIDEO_CLOCK_START", "2026-01-01T00:00:00Z").strip()

# demo cameras: name -> seconds into the demo video, e.g. "cam1:0,cam2:600"
DEMO_STREAMS = {
    name.strip(): float(offset)
    for name, offset in (pair.split(":") for pair in os.getenv("DEMO_STREAMS", "cam1:0,cam2:600").split(",") if ":" in pair)
}
# hosts a live camera address may point to, comma separated
STREAM_HOSTS = {h.strip() for h in os.getenv("STREAM_HOSTS", "").split(",") if h.strip()}
# largest image upload accepted, in MB
MAX_UPLOAD_BYTES = int(float(os.getenv("MAX_UPLOAD_MB", 15)) * 1024 * 1024)
# load plate models at startup
PLATE_PRELOAD = os.getenv("PLATE_PRELOAD", "false").strip().lower() == "true"

# Server bind settings — 0.0.0.0 makes it reachable inside Docker
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", 8001))
