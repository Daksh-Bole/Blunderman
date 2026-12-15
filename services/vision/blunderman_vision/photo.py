"""Photos of real boards: find the board's four corners and warp it flat.

The corners are found automatically when the board's outer edge stands out from
the table; otherwise the caller passes the corners a person dragged into place.
"""

from __future__ import annotations

import cv2
import numpy as np


def order_corners(points: np.ndarray) -> np.ndarray:
    """Top-left, top-right, bottom-right, bottom-left."""
    pts = np.asarray(points, dtype=np.float32).reshape(4, 2)
    sums = pts.sum(axis=1)
    diffs = np.diff(pts, axis=1).ravel()
    return np.array([pts[np.argmin(sums)], pts[np.argmin(diffs)], pts[np.argmax(sums)], pts[np.argmax(diffs)]], dtype=np.float32)


def find_board_corners(image: np.ndarray) -> np.ndarray | None:
    """The largest convex four-sided outline covering at least 15% of the image, or None."""
    scale = 900 / max(image.shape[:2])
    small = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else image
    scale = min(scale, 1.0)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(gray, 40, 120)
    edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=2)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    area_min = 0.15 * small.shape[0] * small.shape[1]
    best: tuple[float, np.ndarray] | None = None
    for contour in contours:
        hull = cv2.convexHull(contour)
        area = cv2.contourArea(hull)
        if area < area_min:
            continue
        approx = cv2.approxPolyDP(hull, 0.02 * cv2.arcLength(hull, True), True)
        if len(approx) != 4:
            continue
        if best is None or area > best[0]:
            best = (area, approx.reshape(4, 2).astype(np.float32) / scale)
    return order_corners(best[1]) if best else None


def warp_board(image: np.ndarray, corners: np.ndarray, size: int = 512) -> np.ndarray:
    """A top-down, size x size view of the board given its four corners in any order."""
    source = order_corners(corners)
    target = np.array([[0, 0], [size - 1, 0], [size - 1, size - 1], [0, size - 1]], dtype=np.float32)
    matrix = cv2.getPerspectiveTransform(source, target)
    return cv2.warpPerspective(image, matrix, (size, size), flags=cv2.INTER_LINEAR)
