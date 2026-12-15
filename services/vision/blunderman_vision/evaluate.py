"""Measures board recognition on boards the model never saw in training.

1. Held-out piece sets: four Lichess piece styles excluded from training, random
   themes and screenshot damage, positions from games not used in training.
2. A different renderer: boards drawn by python-chess's SVG code (its own border,
   coordinates and highlight style), placed somewhere inside a fake web page, so
   the whole pipeline runs, including finding the board.

    python -m blunderman_vision.evaluate --boards 300
"""

from __future__ import annotations

import argparse
import io
import json
from pathlib import Path

import cairosvg
import chess
import chess.pgn
import chess.svg
import cv2
import numpy as np

from .board import BoardRecognizer
from .locate import find_board
from .pieces import HELDOUT_SETS, fetch_piece_sets
from .synth import THEMES, degrade, labels, random_style, render

ROOT = Path(__file__).resolve().parent.parent
TEST_GAMES = ROOT.parent.parent / "apps" / "server" / "test" / "fixtures" / "games.json"


def test_positions() -> list[chess.Board]:
    boards = []
    for entry in json.loads(TEST_GAMES.read_text()):
        game = chess.pgn.read_game(io.StringIO(entry["pgn"]))
        board = game.board()
        for move in game.mainline_moves():
            board.push(move)
            boards.append(board.copy(stack=False))
    return boards


def heldout_sets(recognizer: BoardRecognizer, positions: list[chess.Board], count: int, rng: np.random.Generator) -> dict:
    squares_right = boards_right = 0
    for i in range(count):
        board = positions[int(rng.integers(len(positions)))]
        style = random_style(rng, HELDOUT_SETS)
        flipped = bool(rng.random() < 0.3)
        image = degrade(render(board, style, flipped), rng)
        probs = recognizer.probabilities(image)
        predicted = probs.argmax(axis=1)
        truth = labels(board, flipped)
        squares_right += int((predicted == truth).sum())
        boards_right += int((predicted == truth).all())
    return {"boards": count, "squareAccuracy": squares_right / (64 * count), "boardAccuracy": boards_right / count}


def fake_page(board_png: np.ndarray, rng: np.random.Generator) -> tuple[np.ndarray, tuple[int, int]]:
    h, w = board_png.shape[:2]
    page_w, page_h = int(w * rng.uniform(1.3, 1.9)), int(h * rng.uniform(1.1, 1.5))
    background = np.full((page_h, page_w, 3), rng.integers(20, 245), dtype=np.uint8)
    for _ in range(int(rng.integers(3, 8))):  # panels, buttons and text around the board
        x0, y0 = int(rng.integers(0, page_w - 20)), int(rng.integers(0, page_h - 20))
        x1, y1 = min(page_w, x0 + int(rng.integers(30, 260))), min(page_h, y0 + int(rng.integers(12, 60)))
        cv2.rectangle(background, (x0, y0), (x1, y1), tuple(int(c) for c in rng.integers(0, 255, 3)), -1)
        cv2.putText(background, "Nf3 e6 Bb5+", (x0 + 4, y1 - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 1, cv2.LINE_AA)
    x, y = int(rng.integers(0, page_w - w)), int(rng.integers(0, page_h - h))
    background[y : y + h, x : x + w] = board_png
    return background, (x, y)


def other_renderer(recognizer: BoardRecognizer, positions: list[chess.Board], count: int, rng: np.random.Generator) -> dict:
    found = squares_right = boards_right = 0
    for i in range(count):
        board = positions[int(rng.integers(len(positions)))]
        light, dark = THEMES[int(rng.integers(len(THEMES)))]
        size = int(rng.integers(240, 640))
        orientation = chess.WHITE if rng.random() < 0.7 else chess.BLACK
        lastmove = board.peek() if board.move_stack else None
        svg = chess.svg.board(
            board,
            size=size,
            coordinates=bool(rng.random() < 0.6),
            orientation=orientation,
            lastmove=lastmove,
            colors={"square light": light, "square dark": dark},
        )
        png = cv2.imdecode(np.frombuffer(cairosvg.svg2png(bytestring=svg.encode()), np.uint8), cv2.IMREAD_COLOR)
        page, _ = fake_page(png, rng)
        page = degrade(page, rng)
        try:
            box = find_board(page)
        except ValueError:
            continue
        found += 1
        result = recognizer.recognize(page, box, flipped=orientation == chess.BLACK)
        predicted = result.placement
        truth = board.board_fen()
        if predicted == truth:
            boards_right += 1
        recognized = chess.Board(None)
        recognized.set_board_fen(predicted)
        squares_right += sum(recognized.piece_at(sq) == board.piece_at(sq) for sq in chess.SQUARES)
    return {
        "boards": count,
        "boardFound": found / count,
        "squareAccuracy": squares_right / (64 * max(1, found)),
        "boardAccuracy": boards_right / count,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--boards", type=int, default=300)
    parser.add_argument("--seed", type=int, default=99)
    parser.add_argument("--json", type=Path, default=ROOT / "models" / "board-squares.eval.json")
    args = parser.parse_args()
    fetch_piece_sets(HELDOUT_SETS)
    recognizer = BoardRecognizer()
    positions = test_positions()
    rng = np.random.default_rng(args.seed)
    results = {
        "heldOutPieceSets": heldout_sets(recognizer, positions, args.boards, rng),
        "otherRendererInPage": other_renderer(recognizer, positions, args.boards, rng),
    }
    print(json.dumps(results, indent=2))
    args.json.write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
