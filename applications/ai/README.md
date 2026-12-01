# AI/ML Service

Centralized AI and machine learning service for CityPulse.

---

## Tech Stack

- Python 3.11
- FastAPI + Uvicorn
- PyTorch + torchvision (MobileNetV2 occupancy model)
- Ultralytics 8.4.46 (YOLO26 plate detector and reader)
- ONNX Runtime (CPU inference in deployment)
- MongoDB (Motor) for the inference log
- Pillow
- Kaggle (Tesla T4) for training

---

## Project Structure

```
ai/
├── ai-models/                   # model training, weights, notebooks
│   ├── parking-occupancy/
│   │   └── mobilenetv2/
│   │       ├── notebooks/       # phase 1 and phase 2 training
│   │       ├── weights/         # trained weights
│   │       └── exported/        # exported artifacts
│   ├── parking-slot-detection/
│   │   └── VPS-Net/             # VPS-Net reproduction
│   ├── plate-recognition/       # plate detector: notebooks, training output
│   └── plate-num-read/          # plate reader: notebooks, training output
│
├── api-services/                # fastapi inference services
│   ├── .env                     # environment variables (gitignored)
│   ├── config.py                # env vars, model paths
│   ├── main.py                  # app entry point
│   ├── predictor.py             # model loading and inference
│   ├── onnx_backend.py          # onnx inference
│   ├── plate_decoding.py        # plate rules and layout decoding
│   ├── plate_layers.py          # layout head for the reader
│   ├── video_source.py          # demo video frames
│   ├── workers.py               # model work off the request loop
│   ├── uploads.py               # upload size limit
│   ├── requirements.txt         # python dependencies
│   ├── weights/                 # model weights for deployment
│   │   ├── mobilenetv2/         # occupancy, phase 1 and phase 2
│   │   ├── plate-detector-yolo26n/
│   │   ├── plate-reader-layout/ # reader with layout head, class list
│   │   ├── vps-net/
│   │   └── onnx/                # occupancy, plate detector, reader, layout
│   ├── auth/                    # api token verification
│   ├── db/                      # mongodb connection
│   ├── models/                  # pydantic schemas
│   ├── routes/                  # api endpoints
│   ├── static/                  # live view page
│   └── videos/                  # demo videos
│
├── data/                        # datasets (gitignored)
│   ├── parking-occupancy-merged/
│   ├── CNRPark/
│   ├── PKLot/
│   ├── bangladeshi-lpr/
│   └── local-data/
│
└── requirements.txt             # shared python dependencies
```

---

## Services

| Service | Path | Description |
|---------|------|-------------|
| Inference API | `api-services/` | FastAPI service for slot occupancy, plate detection and plate reading (PyTorch or ONNX) |
| Occupancy training | `ai-models/parking-occupancy/mobilenetv2/notebooks/` | Kaggle notebooks for the MobileNetV2 occupancy model |
| VPS-Net reproduction | `ai-models/parking-slot-detection/VPS-Net/notebooks/` | VPS-Net occupancy classifier trained and tested on ps2.0 |
| Plate detector training | `ai-models/plate-recognition/notebooks/kaggle/` | dataset build, YOLO26n detector, paper reproduction, detector test, vehicle fine-tune |
| Plate reader training | `ai-models/plate-num-read/notebooks/kaggle/` | reading dataset, YOLO26 readers, ablation runs, layout head, plate rules, ONNX export |

---

## Models

| Model | Architecture | Task | Accuracy | Status |
|-------|-------------|------|----------|--------|
| Parking Occupancy | MobileNetV2 | binary classification (empty/occupied) | 97.28% (phase 1, unseen lot) | archived |
| Parking Occupancy | MobileNetV2 | binary classification (empty/occupied) | 99.18% (phase 2, unseen lot) | deployed (ONNX) |
| Plate Detector | YOLO26n | licence plate detection | 0.981 mAP@0.5 (865 test images) | deployed (ONNX) |
| Plate Reader | YOLO26s + layout head | Bangla plate reading, 103 classes | 86.5% plates fully right, 3.70% CER (778 test plates) | deployed (ONNX) |
| Vehicle Type | YOLO26n, 7 classes | plate + vehicle type detection | 0.980 mAP@0.5 on plates (865 test images) | trained, not deployed |

### Run log

**Slot occupancy**

| Run | Params | Test set | Accuracy |
|---|---|---|---|
| MobileNetV2, phase 1 (head only) | 2.2M | UFPR05, unseen lot | 97.28% |
| MobileNetV2, phase 2 (all layers) | 2.2M | UFPR05, unseen lot | 99.18% |
| VPS-Net DCNN, our run | 2.36M | VPS-Net test, 2,173 slots | 98.53% |
| VPS-Net DCNN, paper | 2.36M | VPS-Net test, 2,145 slots | 99.48% |

**Plate detector** (paper test: 553 images; full test: 865 images)

| Run | Params | Accuracy, paper test | mAP@0.5, paper test | mAP@0.5, full test | ms |
|---|---|---|---|---|---|
| YOLO26n | 2.4M | 96.20% | 0.991 | 0.981 | 3.0 |
| YOLO26s | - | 96.20% | 0.990 | 0.980 | 7.7 |
| YOLO26m | - | 96.02% | 0.988 | 0.978 | 23.7 |
| YOLOv8m, paper setup (our run) | 25.8M | 97.11% | 0.991 | 0.910 | 20.9 |
| YOLOv8m, two-stage (our run) | 25.8M | 96.93% | 0.994 | 0.912 | 20.4 |
| YOLOv8m, paper | 25.8M | 97.11% | - | - | - |
| YOLOv8m, two-stage, paper | 25.8M | 97.83% | - | - | - |

**Plate reader** (778 test plates unless noted)

| Run | Params | Plates fully right | CER | mAP50 | mAP50-95 |
|---|---|---|---|---|---|
| YOLO26n reader (218 bd-lpr plates) | - | 71.1% | 5.5% | - | - |
| YOLO26s reader (218 bd-lpr plates) | - | 75.7% | 4.4% | - | - |
| YOLO26s base | 9.51M | 80.7% | 5.82% | 0.954 | 0.701 |
| + augmentation | 9.51M | 80.2% | 6.94% | 0.949 | 0.704 |
| + augmentation, 416 px | 9.51M | 74.0% | 6.21% | 0.952 | 0.705 |
| + DCNv2 | 9.60M | 81.0% | 5.96% | 0.954 | 0.708 |
| + P2 head | 9.87M | 79.7% | 5.91% | 0.952 | 0.707 |
| + SPD-Conv | 15.31M | 81.5% | 5.81% | 0.952 | 0.707 |
| + layout head | 9.77M | 78.8% | 6.35% | 0.956 | 0.695 |
| Layout-head reader, no decoding | - | 79.9% | 5.42% | - | - |
| + fixed plate rules | - | 85.9% | 4.02% | - | - |
| + learned layout (deployed) | - | 86.5% | 3.70% | - | - |
| + redraw and fit | - | 86.6% | 3.70% | - | - |
| Deployed, 218 bd-lpr plates | - | 83.5% | - | - | - |
| ViT + BanglaBERT, our run (218 bd-lpr plates) | - | 31.2% | 21.2% | - | - |
| ViT + BanglaBERT, paper (MMHQ) | - | - | 13.23% | - | - |

**Vehicle type** (plate scores on the 865 plate test images)

| Run | Classes | Precision | Recall | mAP50 | mAP50-95 |
|---|---|---|---|---|---|
| Plate detector (before) | 1 | 0.979 | 0.955 | 0.981 | 0.730 |
| Joint fine-tune | 7 | 0.975 | 0.970 | 0.980 | 0.737 |

---

## Setup

```bash
# create virtual environment
python -m venv .venv
.venv\Scripts\activate        # windows
source .venv/bin/activate     # linux

# install dependencies
pip install -r requirements.txt
```

Swagger docs at http://localhost:8000/docs

---

## Data

Datasets are stored in `data/` and gitignored. Download from:

- parking-occupancy-merged: https://www.kaggle.com/datasets/raahad/parking-occupancy-merged
- bangla-licence-plates (private): https://www.kaggle.com/datasets/raahad/bangla-licence-plates
- bangla-plate-detection (private): https://www.kaggle.com/datasets/raahad/bangla-plate-detection
- bangla-plate-reading (private): https://www.kaggle.com/datasets/raahad/bangla-plate-reading
- vehicle-local (private): https://www.kaggle.com/datasets/raahad/vehicle-local
- vehicle-local annotations (private): https://platform.ultralytics.com/rahad/datasets/vehicle-local
- PKLot: https://web.inf.ufpr.br/vri/databases/parking-lot-database/
- ps2.0 (VPS-Net images): https://drive.google.com/uc?id=1i1pSnkIRyTgt6kmWr_sN6jrasX2HngWc
- VPS-Net occupancy annotations: https://drive.google.com/uc?id=1IQxiXrfdIxfpHaTWyXGHQCvZUSRMTGSK
