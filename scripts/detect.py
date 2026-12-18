"""Local YuNet detection only. Read RGB pixels from the same decoder as the compositor."""
from pathlib import Path
import sys
import json
import numpy as np
import cv2 as cv

w, h = map(int, sys.argv[1:3])
im = np.frombuffer(sys.stdin.buffer.read(), dtype=np.uint8).reshape(h, w, 3)
cv.setNumThreads(4)
model = Path(__file__).resolve().parent.parent / "assets" / "face_detection_yunet_2023mar.onnx"
net = cv.FaceDetectorYN.create("onnx", np.frombuffer(model.read_bytes(), np.uint8),
                               np.empty(0, np.uint8), (320, 320), .53, .3, 5000)
candidates = []
for edge in (800, 1200, 1800, 2500):
    s = min(1, edge / max(w, h))
    sample = cv.resize(im, None, fx=s, fy=s, interpolation=cv.INTER_AREA)
    net.setInputSize((sample.shape[1], sample.shape[0]))
    hits = net.detect(cv.cvtColor(sample, cv.COLOR_RGB2BGR))[1]
    for b in ([] if hits is None else hits):
        box = b[:4] / s
        if min(box[2:]) >= 12 and (box[2] >= 18 or b[-1] >= .85):
            candidates.append((float(b[-1]), box))
    if s == 1:
        break
def duplicate(a, b):
    overlap = np.prod(np.maximum(0, np.minimum(a[:2]+a[2:], b[:2]+b[2:])-np.maximum(a[:2], b[:2])))
    return overlap > .45 * (np.prod(a[2:]) + np.prod(b[2:]) - overlap)
boxes = []
for score, box in sorted(candidates, key=lambda item: -item[0]):
    if not any(duplicate(box, other) for other in boxes):
        boxes.append(box)
print(json.dumps([b.round().astype(int).tolist() for b in boxes]))

