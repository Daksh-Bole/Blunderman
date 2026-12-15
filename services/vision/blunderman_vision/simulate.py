"""Benchmark for the decoder on simulated handwriting-recognition errors.

No handwriting model is trained in this repository yet, so this simulates one:
each true move is misread with realistic character confusions, and the
simulated recognizer returns its top guesses with probabilities. The benchmark
compares the recognizer's own first guess with the decoder's legal game.

    python -m blunderman_vision.simulate --rates 0.03 0.06 0.12

The numbers measure the decoder, not a real recognizer: real errors will differ.
"""

from __future__ import annotations

import argparse
import io
import json
import random
import time
from pathlib import Path

import chess.pgn

from .scoresheet import CONFUSABLE, Reading, decode

ROOT = Path(__file__).resolve().parent.parent
GAME_FILES = [
    ROOT.parent.parent / "apps" / "server" / "sample" / "sample-games.json",
    ROOT.parent.parent / "apps" / "server" / "test" / "fixtures" / "games.json",
]
ALPHABET = "abcdefgh12345678NBRQKOx+=-"


def misread(san: str, rng: random.Random, rate: float) -> str:
    out = []
    for ch in san:
        roll = rng.random()
        if ch in "x+#" and roll < rate * 0.6:
            continue  # dropped
        if roll < rate:
            options = sorted(CONFUSABLE.get(ch, ())) if rng.random() < 0.8 else list(ALPHABET)
            if options:
                out.append(rng.choice(options))
                continue
        out.append(ch)
    return "".join(out) or san


def recognizer_guesses(san: str, rng: random.Random, rate: float, k: int = 4) -> list[Reading]:
    """What a fallible recognizer might return for one written move.

    Its first guess is the move with each character misread at `rate`, so it is right
    about (1 - rate) ** len(move) of the time. When it is wrong, the true move is
    usually, not always, one of its runner-up guesses. Probabilities favour the first guess.
    """
    first = misread(san, rng, rate)
    readings = [first]
    if first != san and rng.random() < 0.75:
        readings.append(san)
    attempts = 0
    while len(readings) < k and attempts < 20:
        attempts += 1
        alternative = misread(san, rng, max(0.25, rate * 3))
        if alternative not in readings:
            readings.append(alternative)
    runners_up = readings[1:]
    rng.shuffle(runners_up)
    readings = [first, *runners_up]
    top = rng.uniform(0.45, 0.85)
    rest = [1 / (i + 1) for i in range(len(readings) - 1)]
    scale = (1 - top) / sum(rest) if rest else 0
    return [Reading(readings[0], top), *(Reading(text, w * scale) for text, w in zip(readings[1:], rest))]


def load_games(limit: int | None) -> list[list[str]]:
    games: list[list[str]] = []
    for path in GAME_FILES:
        if not path.exists():
            continue
        for entry in json.loads(path.read_text()):
            game = chess.pgn.read_game(io.StringIO(entry["pgn"]))
            if game is None:
                continue
            board = game.board()
            sans = []
            for move in game.mainline_moves():
                sans.append(board.san(move))
                board.push(move)
            games.append(sans)
    return games[:limit] if limit else games


def run(rates: list[float], limit: int | None, seed: int) -> list[dict[str, float]]:
    games = load_games(limit)
    results = []
    for rate in rates:
        rng = random.Random(seed)
        total = raw_right = in_guesses = decoded_right = flagged_wrong = flagged = 0
        started = time.time()
        for sans in games:
            plies = [recognizer_guesses(san, rng, rate) for san in sans]
            result = decode(plies)
            for san, guesses, move in zip(sans, plies, result.moves):
                total += 1
                raw_right += guesses[0].text == san
                in_guesses += any(g.text == san for g in guesses)
                decoded_right += move.san == san
                if move.confidence < 0.6:
                    flagged += 1
                    flagged_wrong += move.san != san
        wrong = total - decoded_right
        results.append(
            {
                "noise": rate,
                "moves": total,
                "recognizerTop1": raw_right / total,
                "truthAmongGuesses": in_guesses / total,
                "decoded": decoded_right / total,
                "flaggedForReview": flagged / total,
                "errorsCaughtByFlag": flagged_wrong / wrong if wrong else 1.0,
                "secondsPerGame": (time.time() - started) / len(games),
            }
        )
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rates", type=float, nargs="+", default=[0.03, 0.06, 0.12])
    parser.add_argument("--games", type=int, default=None)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--json", type=Path, default=None)
    args = parser.parse_args()
    results = run(args.rates, args.games, args.seed)
    print("noise  moves  recognizer top-1  truth in guesses  decoded  flagged  errors flagged  s/game")
    for r in results:
        print(
            f"{r['noise']:.2f}  {r['moves']:5d}  {r['recognizerTop1']:16.1%}  {r['truthAmongGuesses']:16.1%}  "
            f"{r['decoded']:7.1%}  {r['flaggedForReview']:7.1%}  {r['errorsCaughtByFlag']:14.1%}  {r['secondsPerGame']:.2f}"
        )
    if args.json:
        args.json.write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
