"""From a board image to a position: find the board, classify all 64 squares, tidy up the result."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import chess
import numpy as np

from . import CLASSES, FEN_LETTER
from .locate import BoardBox, find_board
from .squares import split_squares, to_tensor_batch

DEFAULT_MODEL = Path(__file__).resolve().parent.parent / "models" / "board-squares.onnx"
SQUARE_NAMES = [chess.square_name(chess.square(col, 7 - row)) for row in range(8) for col in range(8)]


@dataclass
class SquareReading:
    square: str
    piece: str | None
    confidence: float


@dataclass
class Recognition:
    fen: str
    placement: str
    squares: list[SquareReading]
    box: BoardBox
    flipped: bool
    warnings: list[str] = field(default_factory=list)

    @property
    def low_confidence(self) -> list[str]:
        return [s.square for s in self.squares if s.confidence < 0.8]


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - logits.max(axis=1, keepdims=True)
    exp = np.exp(shifted)
    return exp / exp.sum(axis=1, keepdims=True)


class BoardRecognizer:
    def __init__(self, model_path: Path | str = DEFAULT_MODEL) -> None:
        import onnxruntime as ort

        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self.session = ort.InferenceSession(str(model_path), options, providers=["CPUExecutionProvider"])

    def probabilities(self, board_image: np.ndarray) -> np.ndarray:
        """64 x 13 class probabilities, top-left square first."""
        batch = to_tensor_batch(split_squares(board_image))
        (logits,) = self.session.run(None, {"squares": batch})
        return _softmax(logits)

    def recognize(self, image: np.ndarray, box: BoardBox | None = None, flipped: bool | None = None) -> Recognition:
        box = box or find_board(image)
        probs = self.probabilities(box.crop(image))
        warnings: list[str] = []

        classes = probs.argmax(axis=1)
        if flipped is None:
            flipped = _looks_flipped(classes)
        if flipped:
            probs = probs[::-1].copy()
            classes = classes[::-1].copy()
        classes, fixes = _make_legal(probs, classes)
        warnings.extend(fixes)

        board = chess.Board(None)
        readings: list[SquareReading] = []
        for index, cls in enumerate(classes):
            name = SQUARE_NAMES[index]
            piece = None if cls == 0 else CLASSES[cls]
            if piece:
                board.set_piece_at(chess.parse_square(name), chess.Piece.from_symbol(FEN_LETTER[piece]))
            readings.append(SquareReading(name, piece, float(probs[index, cls])))

        board.turn = chess.WHITE
        board.castling_rights = _castling(board)
        if not board.is_valid():
            warnings.append("The position is not legal as read. Check the highlighted squares.")
        return Recognition(board.fen(), board.board_fen(), readings, box, bool(flipped), warnings)


def _looks_flipped(classes: np.ndarray) -> bool:
    """Boards are usually shown from White's side. If White's pieces sit mostly at the top, assume Black's view."""
    grid = classes.reshape(8, 8)
    white = (grid >= 1) & (grid <= 6)
    black = grid >= 7
    rows = np.arange(8)[:, None]
    white_rank = (rows * white).sum() / max(1, white.sum())
    black_rank = (rows * black).sum() / max(1, black.sum())
    if white.sum() + black.sum() < 4:
        return False
    return bool(white_rank < black_rank - 0.5)


def _make_legal(probs: np.ndarray, classes: np.ndarray) -> tuple[np.ndarray, list[str]]:
    """Exactly one king per side and no pawns on the first or last rank, using the next most likely reading."""
    classes = classes.copy()
    fixes: list[str] = []
    for king, name in ((CLASSES.index("wK"), "White"), (CLASSES.index("bK"), "Black")):
        found = np.where(classes == king)[0]
        if len(found) == 0:
            # Never on top of the other king, which a board with no clear kings would otherwise invite.
            scores = probs[:, king].copy()
            scores[np.isin(classes, [CLASSES.index("wK"), CLASSES.index("bK")])] = -1
            best = int(np.argmax(scores))
            classes[best] = king
            fixes.append(f"No {name.lower()} king was clear; placed it on {SQUARE_NAMES[best]}.")
        elif len(found) > 1:
            keep = found[np.argmax(probs[found, king])]
            for index in found:
                if index != keep:
                    alternatives = probs[index].copy()
                    alternatives[king] = 0
                    classes[index] = int(np.argmax(alternatives))
            fixes.append(f"Saw more than one {name.lower()} king; kept the clearest.")
    pawns = [CLASSES.index("wP"), CLASSES.index("bP")]
    for index in list(range(8)) + list(range(56, 64)):
        if classes[index] in pawns:
            alternatives = probs[index].copy()
            alternatives[pawns] = 0
            alternatives[[CLASSES.index("wK"), CLASSES.index("bK")]] = 0
            classes[index] = int(np.argmax(alternatives))
            fixes.append(f"A pawn cannot stand on {SQUARE_NAMES[index]}; read it again.")
    return classes, fixes


def _castling(board: chess.Board) -> int:
    rights = chess.BB_EMPTY
    if board.piece_at(chess.E1) == chess.Piece(chess.KING, chess.WHITE):
        if board.piece_at(chess.H1) == chess.Piece(chess.ROOK, chess.WHITE):
            rights |= chess.BB_H1
        if board.piece_at(chess.A1) == chess.Piece(chess.ROOK, chess.WHITE):
            rights |= chess.BB_A1
    if board.piece_at(chess.E8) == chess.Piece(chess.KING, chess.BLACK):
        if board.piece_at(chess.H8) == chess.Piece(chess.ROOK, chess.BLACK):
            rights |= chess.BB_H8
        if board.piece_at(chess.A8) == chess.Piece(chess.ROOK, chess.BLACK):
            rights |= chess.BB_A8
    return rights
