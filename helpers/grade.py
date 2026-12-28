# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["pyiqa==0.1.17", "torch==2.16.0", "torchvision==0.29.2", "timm==1.0.32", "transformers==5.27.1", "numpy==2.5.5", "pillow==13.0.0"]
# ///
"""Reads {"key","path"} lines and writes {"key","technical","appeal"} lines, one reply per request."""
import json
import os
import sys

# Libraries print progress to stdout. Keep the real stdout for replies only.
replies = os.fdopen(os.dup(1), "w")
os.dup2(2, 1)
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

import pyiqa  # noqa: E402
import torch  # noqa: E402
from PIL import Image  # noqa: E402
from torchvision.transforms.functional import to_tensor  # noqa: E402


def reply(value):
    replies.write(json.dumps(value) + "\n")
    replies.flush()


device = "mps" if torch.backends.mps.is_available() else "cpu"
# The checkpoints include the backbone, so skip its separate download.
technical, appeal = (
    pyiqa.create_metric(name, device=device, backbone_pretrain=False)
    for name in ("topiq_nr-spaq", "topiq_iaa_res50")
)
reply({"ready": True})

for line in sys.stdin:
    item = json.loads(line)
    try:
        image = to_tensor(Image.open(item["path"]).convert("RGB")).unsqueeze(0)
        scores = {"technical": float(technical(image)), "appeal": float(appeal(image))}
        reply({"key": item["key"], **scores})
    except Exception as error:
        reply({"key": item["key"], "error": str(error)})
