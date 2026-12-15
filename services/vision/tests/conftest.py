import io

import cairosvg
import chess
import chess.svg
import cv2
import numpy as np
import pytest

from blunderman_vision.board import DEFAULT_MODEL


def svg_board(board: chess.Board, size: int = 400, coordinates: bool = False, orientation: bool = chess.WHITE) -> np.ndarray:
    """A board drawn by python-chess's own SVG renderer, so tests need no downloads."""
    svg = chess.svg.board(board, size=size, coordinates=coordinates, orientation=orientation,
                          colors={"square light": "#f0d9b5", "square dark": "#b58863"})
    png = cairosvg.svg2png(bytestring=svg.encode())
    return cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_COLOR)


@pytest.fixture
def needs_model():
    if not DEFAULT_MODEL.exists():
        pytest.skip("trained model not present; run python -m blunderman_vision.train")
