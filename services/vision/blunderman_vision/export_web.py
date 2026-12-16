"""Exports the square classifier for the web app, and parity fixtures for its TypeScript port.

The online demo reads boards in the browser with a TypeScript port of this package
(packages/core/src/vision). It needs the model's weights as plain float32 numbers,
in the order the layers run, and test cases that pin the port to what this Python
code does on the same pixels.

    python -m blunderman_vision.export_web            # weights only
    python -m blunderman_vision.export_web --fixtures 6
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import zlib
from pathlib import Path

import cairosvg
import chess
import chess.svg
import cv2
import numpy as np

from .board import DEFAULT_MODEL, BoardRecognizer
from .evaluate import fake_page, test_positions
from .locate import find_board
from .pieces import HELDOUT_SETS
from .synth import THEMES, degrade, random_style, render

REPO = Path(__file__).resolve().parents[3]
WEIGHTS_OUT = REPO / "apps" / "web" / "public" / "vision" / "board-squares.bin"
FIXTURES_OUT = REPO / "packages" / "core" / "test" / "fixtures" / "vision"


def export_weights(model_path: Path = DEFAULT_MODEL, out: Path = WEIGHTS_OUT) -> dict:
    import onnx
    from onnx import numpy_helper

    model = onnx.load(str(model_path))
    initializers = {init.name: numpy_helper.to_array(init) for init in model.graph.initializer}
    layers = []
    chunks = []
    for node in model.graph.node:
        params = [name for name in node.input if name in initializers]
        if not params:
            continue
        weight, bias = (initializers[name].astype("<f4") for name in params)
        layers.append({"op": node.op_type, "weight": list(weight.shape), "bias": list(bias.shape)})
        chunks += [weight.ravel(), bias.ravel()]
    data = np.concatenate(chunks).astype("<f4").tobytes()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    return {
        "layers": layers,
        "floats": len(data) // 4,
        "sha256": hashlib.sha256(data).hexdigest(),
        "onnxSha256": hashlib.sha256(model_path.read_bytes()).hexdigest(),
    }


def _svg_page(board: chess.Board, rng: np.random.Generator) -> np.ndarray:
    light, dark = THEMES[int(rng.integers(len(THEMES)))]
    svg = chess.svg.board(
        board,
        size=int(rng.integers(240, 400)),
        coordinates=bool(rng.random() < 0.6),
        orientation=chess.WHITE if rng.random() < 0.7 else chess.BLACK,
        lastmove=board.peek() if board.move_stack else None,
        colors={"square light": light, "square dark": dark},
    )
    png = cv2.imdecode(np.frombuffer(cairosvg.svg2png(bytestring=svg.encode()), np.uint8), cv2.IMREAD_COLOR)
    page, _ = fake_page(png, rng)
    return degrade(page, rng)


def _synth_board(board: chess.Board, rng: np.random.Generator) -> np.ndarray:
    style = random_style(rng, HELDOUT_SETS, square=int(rng.integers(28, 48)))
    return degrade(render(board, style, flipped=bool(rng.random() < 0.3)), rng)


def export_fixtures(count: int, seed: int = 11, out: Path = FIXTURES_OUT) -> list[str]:
    rng = np.random.default_rng(seed)
    positions = test_positions()
    recognizer = BoardRecognizer()
    out.mkdir(parents=True, exist_ok=True)
    written = []
    for index in range(count):
        board = positions[int(rng.integers(len(positions)))]
        image = _svg_page(board, rng) if index % 2 == 0 else _synth_board(board, rng)
        box = find_board(image)
        result = recognizer.recognize(image, box)
        probs = recognizer.probabilities(box.crop(image))
        rgba = cv2.cvtColor(image, cv2.COLOR_BGR2RGBA)
        case = {
            "width": int(image.shape[1]),
            "height": int(image.shape[0]),
            "rgba": base64.b64encode(zlib.compress(rgba.tobytes(), 9)).decode(),
            "box": {"x": box.x, "y": box.y, "size": box.size, "method": box.method},
            "probabilities": np.round(probs, 5).tolist(),
            "flipped": result.flipped,
            "fen": result.fen,
            "truth": board.board_fen(),
        }
        path = out / f"case-{index + 1}.json"
        path.write_text(json.dumps(case))
        written.append(path.name)
    return written


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--fixtures", type=int, default=0, help="also write this many parity test cases")
    args = parser.parse_args()
    print(json.dumps(export_weights(), indent=2))
    if args.fixtures:
        print("fixtures:", ", ".join(export_fixtures(args.fixtures)))


if __name__ == "__main__":
    main()
