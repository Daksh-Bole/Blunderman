"""Synthetic chessboard screenshots, as varied as the boards people actually screenshot."""

from __future__ import annotations

from dataclasses import dataclass

import chess
import cv2
import numpy as np

from . import FEN_LETTER, PIECES
from .pieces import sprite

# (light, dark) square colours: common site themes plus a few odd ones.
THEMES = [
    ("#f0d9b5", "#b58863"),  # brown
    ("#dee3e6", "#8ca2ad"),  # blue
    ("#ffffdd", "#86a666"),  # green
    ("#eeeed2", "#769656"),  # another green
    ("#edd6b0", "#b88762"),  # wood-like
    ("#e2e5ea", "#8894a6"),  # slate
    ("#cccccc", "#888888"),  # grey
    ("#9f90b0", "#7d4a8d"),  # purple
    ("#e8e4c9", "#a9a28b"),  # sand
    ("#d9e4e8", "#4b7399"),  # navy
    ("#f2f6fa", "#a6b5c4"),  # pale blue
    ("#e6d2b5", "#8a6a4a"),  # dark wood
]

HIGHLIGHT_COLORS = ["#cdd26a", "#f6f669", "#aaa23a", "#9bc700", "#ffff33", "#82c9ff"]


def hex_bgr(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    r, g, b = (int(value[i : i + 2], 16) for i in (0, 2, 4))
    return b, g, r


@dataclass
class BoardStyle:
    piece_set: str
    light: tuple[int, int, int]
    dark: tuple[int, int, int]
    square: int
    piece_scale: float = 0.95
    coordinates: bool = False
    highlights: tuple[int, ...] = ()
    highlight_color: tuple[int, int, int] = (106, 210, 205)
    check_square: int | None = None


def random_style(rng: np.random.Generator, piece_sets: list[str], square: int | None = None) -> BoardStyle:
    if rng.random() < 0.8:
        light, dark = THEMES[rng.integers(len(THEMES))]
        light_bgr, dark_bgr = hex_bgr(light), hex_bgr(dark)
    else:  # an invented theme: any light colour over a darker one
        base = rng.integers(60, 200, size=3)
        light_bgr = tuple(int(min(255, c + rng.integers(50, 90))) for c in base)
        dark_bgr = tuple(int(c) for c in base)
    highlights: tuple[int, ...] = ()
    if rng.random() < 0.6:
        highlights = tuple(int(s) for s in rng.choice(64, size=2, replace=False))
    return BoardStyle(
        piece_set=piece_sets[rng.integers(len(piece_sets))],
        light=light_bgr,
        dark=dark_bgr,
        square=int(square or rng.integers(28, 96)),
        piece_scale=float(rng.uniform(0.82, 1.0)),
        coordinates=bool(rng.random() < 0.5),
        highlights=highlights,
        highlight_color=hex_bgr(HIGHLIGHT_COLORS[rng.integers(len(HIGHLIGHT_COLORS))]),
        check_square=None,
    )


def random_board(rng: np.random.Generator) -> chess.Board:
    """A random but plausible-looking set of pieces (one king each, no pawns on the back ranks)."""
    board = chess.Board(None)
    squares = list(rng.permutation(64))
    board.set_piece_at(int(squares.pop()), chess.Piece(chess.KING, chess.WHITE))
    board.set_piece_at(int(squares.pop()), chess.Piece(chess.KING, chess.BLACK))
    count = int(rng.integers(0, 30))
    kinds = [chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT, chess.PAWN, chess.PAWN, chess.PAWN]
    for _ in range(count):
        square = int(squares.pop())
        kind = kinds[rng.integers(len(kinds))]
        if kind == chess.PAWN and chess.square_rank(square) in (0, 7):
            kind = chess.KNIGHT
        board.set_piece_at(square, chess.Piece(kind, bool(rng.integers(2))))
    return board


def piece_code(piece: chess.Piece) -> str:
    return ("w" if piece.color == chess.WHITE else "b") + piece.symbol().upper()


def labels(board: chess.Board, flipped: bool = False) -> np.ndarray:
    """Class index for each square in image order: top-left first, row by row."""
    out = np.zeros(64, dtype=np.int64)
    for row in range(8):
        for col in range(8):
            square = chess.square(col, 7 - row) if not flipped else chess.square(7 - col, row)
            piece = board.piece_at(square)
            out[row * 8 + col] = 0 if piece is None else PIECES.index(piece_code(piece)) + 1
    return out


def _paste(canvas: np.ndarray, rgba: np.ndarray, x: int, y: int) -> None:
    h, w = rgba.shape[:2]
    x0, y0 = max(0, x), max(0, y)
    x1, y1 = min(canvas.shape[1], x + w), min(canvas.shape[0], y + h)
    if x1 <= x0 or y1 <= y0:
        return
    piece = rgba[y0 - y : y1 - y, x0 - x : x1 - x]
    alpha = piece[:, :, 3:4].astype(np.float32) / 255.0
    region = canvas[y0:y1, x0:x1].astype(np.float32)
    canvas[y0:y1, x0:x1] = (region * (1 - alpha) + piece[:, :, :3].astype(np.float32) * alpha).astype(np.uint8)


def render(board: chess.Board, style: BoardStyle, flipped: bool = False) -> np.ndarray:
    """Draws a board as a BGR image of 8 x style.square pixels."""
    s = style.square
    image = np.empty((8 * s, 8 * s, 3), dtype=np.uint8)
    for row in range(8):
        for col in range(8):
            colour = style.light if (row + col) % 2 == 0 else style.dark
            image[row * s : (row + 1) * s, col * s : (col + 1) * s] = colour
            if row * 8 + col in style.highlights:
                patch = image[row * s : (row + 1) * s, col * s : (col + 1) * s]
                cv2.addWeighted(patch, 0.55, np.full_like(patch, style.highlight_color), 0.45, 0, dst=patch)
    if style.coordinates:
        for i in range(8):
            files = "abcdefgh" if not flipped else "hgfedcba"
            ranks = "87654321" if not flipped else "12345678"
            # rank digits in the top-left of the left column, file letters bottom-right of the bottom row
            colour_r = style.dark if i % 2 == 0 else style.light
            colour_f = style.light if i % 2 == 0 else style.dark
            cv2.putText(image, ranks[i], (2, i * s + int(s * 0.22)), cv2.FONT_HERSHEY_SIMPLEX, s / 120, colour_r, 1, cv2.LINE_AA)
            cv2.putText(image, files[i], (i * s + int(s * 0.78), 8 * s - 3), cv2.FONT_HERSHEY_SIMPLEX, s / 120, colour_f, 1, cv2.LINE_AA)
    size = max(8, int(round(s * style.piece_scale)))
    offset = (s - size) // 2
    for row in range(8):
        for col in range(8):
            square = chess.square(col, 7 - row) if not flipped else chess.square(7 - col, row)
            piece = board.piece_at(square)
            if piece is not None:
                _paste(image, sprite(style.piece_set, piece_code(piece), size), col * s + offset, row * s + offset)
    return image


def degrade(image: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Screenshot damage: rescaling, blur, JPEG compression, small colour shifts."""
    out = image
    if rng.random() < 0.5:
        scale = rng.uniform(0.6, 1.4)
        h, w = out.shape[:2]
        out = cv2.resize(out, (max(16, int(w * scale)), max(16, int(h * scale))), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
        out = cv2.resize(out, (w, h), interpolation=cv2.INTER_LINEAR)
    if rng.random() < 0.25:
        out = cv2.GaussianBlur(out, (3, 3), rng.uniform(0.3, 1.0))
    if rng.random() < 0.3:
        shift = rng.integers(-18, 19, size=3)
        out = cv2.add(out, np.full_like(out, 0), dtype=cv2.CV_8U)
        out = np.clip(out.astype(np.int16) + shift, 0, 255).astype(np.uint8)
    if rng.random() < 0.6:
        ok, buffer = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, int(rng.integers(45, 96))])
        if ok:
            out = cv2.imdecode(buffer, cv2.IMREAD_COLOR)
    return out


def fen_placement(board: chess.Board) -> str:
    return board.board_fen()


__all__ = ["BoardStyle", "THEMES", "random_style", "random_board", "render", "degrade", "labels", "piece_code", "FEN_LETTER"]
