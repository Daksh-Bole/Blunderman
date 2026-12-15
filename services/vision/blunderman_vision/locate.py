"""Finding the board inside a screenshot.

Along a boundary between two columns of squares, the colour flips from light to
dark on some rows and from dark to light on others. Ordinary page edges flip one
way only. Multiplying the summed positive and negative gradients therefore lights
up the seven internal grid lines of a board and little else; the board is where
seven evenly spaced lines line up in both directions.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np


@dataclass
class BoardBox:
    x: int
    y: int
    size: int
    method: str

    def crop(self, image: np.ndarray) -> np.ndarray:
        return image[self.y : self.y + self.size, self.x : self.x + self.size]


def _profile(gradient: np.ndarray, axis: int) -> np.ndarray:
    positive = np.clip(gradient, 0, None).sum(axis=axis)
    negative = np.clip(-gradient, 0, None).sum(axis=axis)
    profile = np.sqrt(positive * negative)
    return cv2.GaussianBlur(profile.reshape(1, -1).astype(np.float32), (0, 0), 1.0).ravel()


def _peaks(profile: np.ndarray, threshold: float) -> np.ndarray:
    if profile.max() <= 0:
        return np.array([], dtype=int)
    norm = profile / profile.max()
    left = np.r_[0, norm[:-1]]
    right = np.r_[norm[1:], 0]
    return np.where((norm >= left) & (norm > right) & (norm >= threshold))[0]


def _grid_hypotheses(profile: np.ndarray, min_step: float, max_step: float) -> list[tuple[float, float, float]]:
    """(first line, step, score) for every way 7 evenly spaced peaks can be chosen."""
    peaks = _peaks(profile, 0.12)
    if len(peaks) < 7:
        return []
    norm = profile / profile.max()
    found: dict[tuple[int, int], tuple[float, float, float]] = {}
    for i, first in enumerate(peaks):
        for second in peaks[i + 1 :]:
            for gap in range(1, 7):
                step = (second - first) / gap
                if step < min_step or step > max_step:
                    continue
                tolerance = max(1.5, 0.04 * step)
                lines = []
                for k in range(7):
                    target = first + k * step
                    nearest = peaks[np.argmin(np.abs(peaks - target))]
                    if abs(nearest - target) > tolerance:
                        break
                    lines.append(nearest)
                if len(lines) < 7:
                    continue
                refined = np.polyfit(np.arange(7), np.array(lines, dtype=float), 1)
                step_fit, first_fit = float(refined[0]), float(refined[1])
                score = float(sum(norm[int(line)] for line in lines))
                key = (int(round(first_fit)), int(round(step_fit)))
                if key not in found or found[key][2] < score:
                    found[key] = (first_fit, step_fit, score)
    return sorted(found.values(), key=lambda h: -h[2])[:20]


def _checker_consistency(gray: np.ndarray, x0: float, y0: float, step: float) -> float:
    """Share of the 64 squares whose colour sits with its own colour group (light or dark squares).

    Text or a panel edge can line up with the grid one square off; a box shifted by a
    square then includes a row of page background, which breaks the alternation.
    """
    medians = np.empty((8, 8), dtype=np.float32)
    inset = step * 0.08
    for row in range(8):
        for col in range(8):
            ya, yb = int(y0 + row * step + inset), int(y0 + (row + 1) * step - inset)
            xa, xb = int(x0 + col * step + inset), int(x0 + (col + 1) * step - inset)
            patch = gray[max(0, ya) : max(0, yb), max(0, xa) : max(0, xb)]
            medians[row, col] = np.median(patch) if patch.size else 0.0
    parity = (np.add.outer(np.arange(8), np.arange(8)) % 2) == 0
    a, b = np.median(medians[parity]), np.median(medians[~parity])
    if abs(a - b) < 6:
        return 0.0
    own = np.where(parity, a, b)
    other = np.where(parity, b, a)
    return float((np.abs(medians - own) < np.abs(medians - other)).mean())


def locate_board(image: np.ndarray) -> BoardBox | None:
    """Finds a flat, screenshot-style board. Returns None if no grid is found."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32) if image.ndim == 3 else image.astype(np.float32)
    h, w = gray.shape
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    min_step = max(6.0, min(h, w) / 40)
    max_step = min(h, w) / 8 + 1
    xs = _grid_hypotheses(_profile(gx, axis=0), min_step, max_step)[:6]
    ys = _grid_hypotheses(_profile(gy, axis=1), min_step, max_step)[:6]
    best: tuple[tuple[float, float], BoardBox] | None = None
    for x_first, x_step, x_score in xs:
        for y_first, y_step, y_score in ys:
            if abs(x_step - y_step) > 0.06 * max(x_step, y_step):
                continue
            step = (x_step + y_step) / 2
            # Also try the grid shifted by one square each way, in case an outside edge was taken for a grid line.
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    x0, y0 = x_first - step + dx * step, y_first - step + dy * step
                    if x0 < -0.15 * step or y0 < -0.15 * step or x0 + 8 * step > w + 0.15 * step or y0 + 8 * step > h + 0.15 * step:
                        continue
                    consistency = _checker_consistency(gray, x0, y0, step)
                    score = (round(consistency, 2), x_score + y_score - 0.5 * (abs(dx) + abs(dy)))
                    size = int(round(min(8 * step, w - max(0, x0), h - max(0, y0))))
                    box = BoardBox(int(round(max(0, x0))), int(round(max(0, y0))), size, "grid")
                    if best is None or score > best[0]:
                        best = (score, box)
    if best is None or best[0][0] < 0.75:
        return None
    return best[1]


def find_board(image: np.ndarray) -> BoardBox:
    """The board's square bounding box. Falls back to the whole image when it is already cropped to a board."""
    box = locate_board(image)
    if box is not None:
        return box
    h, w = image.shape[:2]
    if 0.85 <= w / h <= 1.18:
        size = min(h, w)
        return BoardBox((w - size) // 2, (h - size) // 2, size, "whole-image")
    raise ValueError("Could not find a chessboard in this image. Crop it to the board and try again.")
