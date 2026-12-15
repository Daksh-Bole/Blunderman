"""Splitting a board image into 64 square crops for the classifier."""

from __future__ import annotations

import cv2
import numpy as np

SQUARE_INPUT = 32


def split_squares(board_image: np.ndarray, size: int = SQUARE_INPUT, jitter: np.random.Generator | None = None) -> np.ndarray:
    """Returns 64 crops of size x size x 3 (BGR), top-left square first, row by row.

    With a random generator, each crop is shifted and scaled slightly, which teaches
    the model to cope with a board grid found a few pixels off.
    """
    h, w = board_image.shape[:2]
    step_y, step_x = h / 8, w / 8
    crops = np.empty((64, size, size, 3), dtype=np.uint8)
    for row in range(8):
        for col in range(8):
            y0, x0 = row * step_y, col * step_x
            y1, x1 = y0 + step_y, x0 + step_x
            if jitter is not None:
                dx, dy = jitter.uniform(-0.06, 0.06, size=2) * (step_x, step_y)
                grow = jitter.uniform(-0.04, 0.06)
                x0, x1 = x0 + dx - grow * step_x, x1 + dx + grow * step_x
                y0, y1 = y0 + dy - grow * step_y, y1 + dy + grow * step_y
            xa, xb = int(max(0, round(x0))), int(min(w, round(x1)))
            ya, yb = int(max(0, round(y0))), int(min(h, round(y1)))
            crop = board_image[ya:yb, xa:xb]
            if crop.size == 0:
                crop = np.zeros((2, 2, 3), dtype=np.uint8)
            crops[row * 8 + col] = cv2.resize(crop, (size, size), interpolation=cv2.INTER_AREA)
    return crops


def to_tensor_batch(crops: np.ndarray) -> np.ndarray:
    """uint8 N x H x W x 3 (BGR) to float32 N x 3 x H x W, scaled to [-0.5, 0.5]."""
    rgb = crops[..., ::-1].astype(np.float32) / 255.0 - 0.5
    return np.ascontiguousarray(rgb.transpose(0, 3, 1, 2))
