# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["insightface==2.2", "onnxruntime==1.32.0", "opencv-python==5.1.0.95", "numpy==2.5.5"]
# ///
"""Reads {"key","path"} lines and writes {"key","faces"} lines, one reply per request."""
import base64
import json
import os
import sys

# InsightFace prints progress to stdout. Keep the real stdout for replies only.
replies = os.fdopen(os.dup(1), "w")
os.dup2(2, 1)
os.environ["ORT_DISABLE_TELEMETRY"] = "1"

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from insightface.app import FaceAnalysis  # noqa: E402


def reply(value):
    replies.write(json.dumps(value) + "\n")
    replies.flush()


app = FaceAnalysis(
    name="buffalo_l",
    root=os.environ.get("FOLIO_FACE_MODELS", "~/.insightface"),
    allowed_modules=["detection", "recognition"],
)
app.prepare(ctx_id=0, det_size=(640, 640))
reply({"ready": True})

for line in sys.stdin:
    item = json.loads(line)
    try:
        image = cv2.imread(item["path"])
        if image is None:
            raise ValueError("Unreadable image")
        height, width = image.shape[:2]
        faces = []
        for face in app.get(image):
            x0, y0, x1, y1 = (float(v) for v in face.bbox)
            vector = np.asarray(face.normed_embedding, dtype="<f4")
            faces.append(
                {
                    "box": [x0 / width, y0 / height, x1 / width, y1 / height],
                    "px": x1 - x0,
                    "score": float(face.det_score),
                    "vector": base64.b64encode(vector.tobytes()).decode(),
                }
            )
        reply({"key": item["key"], "faces": faces})
    except Exception as error:
        reply({"key": item["key"], "error": str(error)})
