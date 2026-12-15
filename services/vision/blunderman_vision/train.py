"""Generates synthetic boards and trains the square classifier, then exports it to ONNX.

    python -m blunderman_vision.train --boards 1400 --epochs 8

Training needs PyTorch (requirements-train.txt). The service itself only needs
onnxruntime to run the exported model.
"""

from __future__ import annotations

import argparse
import json
import random
import time
from pathlib import Path

import chess
import chess.pgn
import io
import numpy as np

from . import CLASSES
from .pieces import TRAIN_SETS, fetch_piece_sets
from .squares import SQUARE_INPUT, split_squares
from .synth import degrade, labels, random_board, random_style, render

ROOT = Path(__file__).resolve().parent.parent
SAMPLE_GAMES = ROOT.parent.parent / "apps" / "server" / "sample" / "sample-games.json"


def game_positions(path: Path, limit: int = 4000, seed: int = 0) -> list[str]:
    """Board placements from real game plies, for realistic piece arrangements."""
    if not path.exists():
        return []
    games = json.loads(path.read_text())
    rng = random.Random(seed)
    fens: list[str] = []
    for game in games:
        parsed = chess.pgn.read_game(io.StringIO(game["pgn"]))
        if parsed is None:
            continue
        board = parsed.board()
        for move in parsed.mainline_moves():
            board.push(move)
            fens.append(board.board_fen())
    rng.shuffle(fens)
    return fens[:limit]


def make_dataset(boards: int, piece_sets: list[str], seed: int, positions: list[str]) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    xs = np.empty((boards * 64, SQUARE_INPUT, SQUARE_INPUT, 3), dtype=np.uint8)
    ys = np.empty(boards * 64, dtype=np.int64)
    for i in range(boards):
        if positions and rng.random() < 0.35:
            board = chess.Board(None)
            board.set_board_fen(positions[int(rng.integers(len(positions)))])
        else:
            board = random_board(rng)
        style = random_style(rng, piece_sets)
        style.square = int(style.square // 4 * 4)
        style.piece_scale = round(style.piece_scale * style.square / 2) * 2 / style.square
        flipped = bool(rng.random() < 0.3)
        image = degrade(render(board, style, flipped), rng)
        xs[i * 64 : (i + 1) * 64] = split_squares(image, jitter=rng)
        ys[i * 64 : (i + 1) * 64] = labels(board, flipped)
    return xs, ys


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--boards", type=int, default=1400)
    parser.add_argument("--val-boards", type=int, default=150)
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--batch", type=int, default=256)
    parser.add_argument("--seed", type=int, default=20)
    parser.add_argument("--out", type=Path, default=ROOT / "models" / "board-squares.onnx")
    args = parser.parse_args()

    import torch
    from torch import nn

    from .model import SquareNet

    torch.manual_seed(args.seed)
    fetch_piece_sets(TRAIN_SETS)
    positions = game_positions(SAMPLE_GAMES)

    started = time.time()
    x_train, y_train = make_dataset(args.boards, TRAIN_SETS, args.seed, positions)
    x_val, y_val = make_dataset(args.val_boards, TRAIN_SETS, args.seed + 1, positions)
    print(f"Generated {len(y_train)} training and {len(y_val)} validation squares in {time.time() - started:.0f} s")
    counts = np.bincount(y_train, minlength=len(CLASSES))
    print("Class counts:", dict(zip(CLASSES, counts.tolist())))

    def batches(x: np.ndarray, y: np.ndarray, shuffle: bool):
        order = np.random.permutation(len(y)) if shuffle else np.arange(len(y))
        for start in range(0, len(y), args.batch):
            idx = order[start : start + args.batch]
            batch = torch.from_numpy(x[idx][..., ::-1].copy()).permute(0, 3, 1, 2).float().div_(255).sub_(0.5)
            if shuffle:  # brightness and contrast jitter per square
                batch = batch * torch.empty(len(idx), 1, 1, 1).uniform_(0.85, 1.15) + torch.empty(len(idx), 1, 1, 1).uniform_(-0.06, 0.06)
            yield batch, torch.from_numpy(y[idx])

    model = SquareNet()
    optimizer = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=1e-4)
    steps = args.epochs * ((len(y_train) + args.batch - 1) // args.batch)
    scheduler = torch.optim.lr_scheduler.OneCycleLR(optimizer, max_lr=3e-3, total_steps=steps, pct_start=0.15)
    loss_fn = nn.CrossEntropyLoss(label_smoothing=0.02)

    for epoch in range(args.epochs):
        model.train()
        t0 = time.time()
        total, correct, loss_sum = 0, 0, 0.0
        for xb, yb in batches(x_train, y_train, shuffle=True):
            optimizer.zero_grad()
            logits = model(xb)
            loss = loss_fn(logits, yb)
            loss.backward()
            optimizer.step()
            scheduler.step()
            loss_sum += loss.item() * len(yb)
            correct += (logits.argmax(1) == yb).sum().item()
            total += len(yb)
        model.eval()
        val_correct = 0
        with torch.no_grad():
            preds = torch.cat([model(xb).argmax(1) for xb, _ in batches(x_val, y_val, shuffle=False)]).numpy()
        val_correct = int((preds == y_val).sum())
        boards_right = int((preds.reshape(-1, 64) == y_val.reshape(-1, 64)).all(axis=1).sum())
        print(
            f"epoch {epoch + 1}/{args.epochs}: loss {loss_sum / total:.4f}, train {correct / total:.4%}, "
            f"val squares {val_correct / len(y_val):.4%}, val boards {boards_right}/{args.val_boards} ({time.time() - t0:.0f} s)"
        )

    args.out.parent.mkdir(parents=True, exist_ok=True)
    dummy = torch.zeros(1, 3, SQUARE_INPUT, SQUARE_INPUT)
    torch.onnx.export(
        model,
        (dummy,),
        str(args.out),
        input_names=["squares"],
        output_names=["logits"],
        dynamic_axes={"squares": {0: "batch"}, "logits": {0: "batch"}},
        opset_version=17,
        dynamo=False,
    )
    meta = {
        "classes": CLASSES,
        "input": [3, SQUARE_INPUT, SQUARE_INPUT],
        "normalisation": "RGB / 255 - 0.5",
        "trainBoards": args.boards,
        "trainPieceSets": TRAIN_SETS,
        "valSquareAccuracy": round(val_correct / len(y_val), 5),
        "valBoardAccuracy": round(boards_right / args.val_boards, 4),
        "trainedSeconds": round(time.time() - started),
    }
    args.out.with_suffix(".json").write_text(json.dumps(meta, indent=2) + "\n")
    print(f"Saved {args.out} ({args.out.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
