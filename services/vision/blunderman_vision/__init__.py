"""Blunderman vision: chessboard images to positions, scoresheets to games."""

__version__ = "0.1.0"

PIECES = ["wK", "wQ", "wR", "wB", "wN", "wP", "bK", "bQ", "bR", "bB", "bN", "bP"]
# Class 0 is an empty square; classes 1-12 follow PIECES.
CLASSES = ["empty", *PIECES]
FEN_LETTER = {"wK": "K", "wQ": "Q", "wR": "R", "wB": "B", "wN": "N", "wP": "P",
              "bK": "k", "bQ": "q", "bR": "r", "bB": "b", "bN": "n", "bP": "p"}
LETTER_PIECE = {letter: code for code, letter in FEN_LETTER.items()}
