"""Piece artwork for synthetic training boards.

The SVGs come from the Lichess repository and are downloaded on demand into a
local cache; they are never committed here. Four sets are held out of training
so accuracy can be measured on piece styles the model has never seen.
"""

from __future__ import annotations

import functools
import urllib.request
from pathlib import Path

import cv2
import numpy as np

from . import PIECES

LICHESS_PIECE_URL = "https://raw.githubusercontent.com/lichess-org/lila/master/public/piece/{set}/{code}.svg"

TRAIN_SETS = [
    "cburnett", "merida", "alpha", "california", "cardinal", "chessnut", "companion", "fresca",
    "gioco", "governor", "kosal", "leipzig", "maestro", "pirouetti", "riohacha", "spatial",
]
HELDOUT_SETS = ["staunty", "tatiana", "reillycraig", "icpieces"]

DEFAULT_CACHE = Path(__file__).resolve().parent.parent / ".cache" / "pieces"


def fetch_piece_sets(sets: list[str], cache_dir: Path = DEFAULT_CACHE) -> None:
    """Downloads any missing SVGs for the given sets."""
    for piece_set in sets:
        folder = cache_dir / piece_set
        folder.mkdir(parents=True, exist_ok=True)
        for code in PIECES:
            target = folder / f"{code}.svg"
            if target.exists() and target.stat().st_size > 0:
                continue
            url = LICHESS_PIECE_URL.format(set=piece_set, code=code)
            with urllib.request.urlopen(url, timeout=30) as response:  # noqa: S310 - fixed https host
                target.write_bytes(response.read())


@functools.lru_cache(maxsize=256)
def sprite(piece_set: str, code: str, size: int, cache_dir: str = str(DEFAULT_CACHE)) -> np.ndarray:
    """One piece rendered to a size x size BGRA image."""
    import cairosvg  # only needed when generating training data

    svg = (Path(cache_dir) / piece_set / f"{code}.svg").read_bytes()
    png = cairosvg.svg2png(bytestring=svg, output_width=size, output_height=size)
    image = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_UNCHANGED)
    if image is None or image.shape[2] != 4:
        raise ValueError(f"Could not render {piece_set}/{code}")
    return image
