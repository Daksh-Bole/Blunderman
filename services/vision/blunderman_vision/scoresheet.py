"""Turning scoresheet readings into a legal game.

A handwriting recognizer (or a person typing from a scoresheet) produces a few
guesses per move, and the guesses are often wrong: "Nf3" read as "Nt3", "Bb5"
as "Bb6", a dropped "x" or a castling written with zeros. The rules of chess
narrow things down a lot: at any point only about 30 moves are legal, and a
wrong move usually makes the next few moves impossible too.

`decode` runs a beam search over the whole game. At each ply it scores every
legal move against the guesses with a weighted edit distance, where common
handwriting confusions are cheap, and keeps the best few partial games. The
answer is always a legal game, with a confidence for each move.
"""

from __future__ import annotations

import functools
import math
import re
from dataclasses import dataclass, field

import chess

# Characters that are easy to confuse in handwriting, both ways round.
_CONFUSABLE_PAIRS = [
    "NK", "NH", "NM", "KR", "KH", "BR", "B8", "BD", "RP", "QO", "Q0", "O0", "Qg",
    "ad", "ao", "a9", "bh", "b6", "bl", "ce", "fl", "ft", "g9", "gq", "hk", "hn",
    "17", "1l", "27", "2z", "38", "35", "49", "4h", "5s", "56", "6b", "6G", "7l", "83",
    "x+", "xy",
]
CONFUSABLE: dict[str, set[str]] = {}
for _a, _b in _CONFUSABLE_PAIRS:
    CONFUSABLE.setdefault(_a, set()).add(_b)
    CONFUSABLE.setdefault(_b, set()).add(_a)

OPTIONAL_CHARS = set("x+#=")


@dataclass
class Reading:
    text: str
    probability: float = 1.0


@dataclass
class DecodedMove:
    ply: int
    san: str
    uci: str
    readings: list[str]
    changed: bool
    confidence: float
    alternatives: list[str]


@dataclass
class DecodeResult:
    moves: list[DecodedMove]
    start_fen: str
    final_fen: str
    cost: float
    complete: bool
    stopped_at: int | None = None

    @property
    def movetext(self) -> str:
        parts: list[str] = []
        board = chess.Board(self.start_fen)
        for move in self.moves:
            if board.turn == chess.WHITE:
                parts.append(f"{board.fullmove_number}. {move.san}")
            elif not parts:
                parts.append(f"{board.fullmove_number}... {move.san}")
            else:
                parts.append(move.san)
            board.push_uci(move.uci)
        return " ".join(parts)


def normalize(text: str) -> str:
    t = text.strip().replace(" ", "")
    t = re.sub(r"[!?]+$", "", t)
    t = re.sub(r"(e\.?p\.?)$", "", t)
    if re.fullmatch(r"[0oO]-?[0oO]-?[0oO]\+?#?", t):
        return "O-O-O" + t[-1] if t[-1] in "+#" else "O-O-O"
    if re.fullmatch(r"[0oO]-?[0oO]\+?#?", t):
        return "O-O" + t[-1] if t[-1] in "+#" else "O-O"
    return t


def _substitution(a: str, b: str) -> float:
    if a == b:
        return 0.0
    if b in CONFUSABLE.get(a, ()):
        return 0.35
    if a.lower() == b.lower():
        return 0.3
    return 1.0


def _indel(c: str) -> float:
    return 0.3 if c in OPTIONAL_CHARS else 0.85


@functools.lru_cache(maxsize=200_000)
def distance(reading: str, san: str) -> float:
    """Weighted edit distance between what was read and a legal move in SAN."""
    a, b = normalize(reading), san
    previous = [0.0]
    for ch in b:
        previous.append(previous[-1] + _indel(ch))
    for ca in a:
        current = [previous[0] + _indel(ca)]
        for j, cb in enumerate(b, start=1):
            current.append(min(previous[j] + _indel(ca), current[j - 1] + _indel(cb), previous[j - 1] + _substitution(ca, cb)))
        previous = current
    return previous[-1]


@dataclass
class _State:
    board: chess.Board
    cost: float
    moves: list[tuple[chess.Move, str]] = field(default_factory=list)
    options: list[list[tuple[float, str]]] = field(default_factory=list)


def decode(
    plies: list[list[Reading]],
    start_fen: str | None = None,
    beam_width: int = 10,
    per_state: int = 5,
    edit_weight: float = 2.5,
    unreadable_cost: float = 2.0,
) -> DecodeResult:
    """The most likely legal game for the given guesses, one list of guesses per ply."""
    start = chess.Board(start_fen) if start_fen else chess.Board()
    beam = [_State(start, 0.0)]
    stopped_at: int | None = None

    for ply, readings in enumerate(plies):
        total = sum(r.probability for r in readings) or 1.0
        guesses = [(normalize(r.text), -math.log(max(r.probability / total, 1e-6))) for r in readings if r.text.strip()]
        expanded: list[tuple[float, _State, chess.Move, str, list[tuple[float, str]]]] = []
        for state in beam:
            scored: list[tuple[float, chess.Move, str]] = []
            for move in state.board.legal_moves:
                san = state.board.san(move)
                if guesses:
                    cost = min(prior + edit_weight * distance(text, san) for text, prior in guesses)
                else:
                    cost = unreadable_cost
                scored.append((cost, move, san))
            if not scored:
                continue
            scored.sort(key=lambda item: item[0])
            options = [(cost, san) for cost, _, san in scored[:4]]
            # With nothing readable every legal move is equally likely, so keep them all
            # and let the following moves decide which one was played.
            keep = scored if not guesses else scored[:per_state]
            for cost, move, san in keep:
                expanded.append((state.cost + cost, state, move, san, options))
        if not expanded:
            stopped_at = ply
            break
        expanded.sort(key=lambda item: item[0])
        beam = _select_beam(expanded, beam_width if guesses else beam_width * 6, beam_width * 6)

    best = min(beam, key=lambda s: s.cost)
    moves: list[DecodedMove] = []
    sharpness = 2.0  # turns cost gaps into confidences: an exact, unambiguous reading lands near 0.9
    for ply, ((move, san), options) in enumerate(zip(best.moves, best.options)):
        texts = [r.text for r in plies[ply]]
        if not any(text.strip() for text in texts):
            # Nothing was read, so the alternatives are the other moves that fit the rest
            # of the game, and the confidence says how much better the chosen one fits.
            fits = _moves_that_fit(beam, ply)
            floor = fits[0][0]
            weights = [math.exp(-sharpness * (cost - floor)) for cost, _ in fits]
            chosen = next(cost for cost, option in fits if option == san)
            confidence = math.exp(-sharpness * (chosen - floor)) / sum(weights)
            alternatives = [option for _, option in fits if option != san][:3]
        else:
            weights = [math.exp(-sharpness * cost) for cost, _ in options]
            chosen = next((math.exp(-sharpness * cost) for cost, option in options if option == san), min(weights))
            confidence = chosen / sum(weights) if san in [o for _, o in options] else chosen / (sum(weights) + chosen)
            alternatives = [option for _, option in options if option != san][:3]
        top = normalize(texts[0]) if texts else ""
        moves.append(
            DecodedMove(
                ply=ply + 1,
                san=san,
                uci=move.uci(),
                readings=texts,
                changed=top != san,
                confidence=round(confidence, 3),
                alternatives=alternatives,
            )
        )
    return DecodeResult(moves, start.fen(), best.board.fen(), round(best.cost, 3), stopped_at is None, stopped_at)


_TIE = 1e-9


def _select_beam(expanded: list, width: int, cap: int) -> list[_State]:
    """The next beam: the cheapest candidates, one per position.

    Candidates that tie with the last one kept stay in too, up to `cap`, so the
    possibilities for a move that could not be read stay open until a later move tells
    them apart.
    """
    beam: list[_State] = []
    seen: set[str] = set()
    last = -math.inf
    for total_cost, state, move, san, options in expanded:
        if len(beam) >= cap or (len(beam) >= width and total_cost > last + _TIE):
            break
        board = state.board.copy(stack=False)
        board.push(move)
        position = " ".join(board.fen().split()[:4])
        if position in seen:
            continue
        seen.add(position)
        beam.append(_State(board, total_cost, [*state.moves, (move, san)], [*state.options, options]))
        last = total_cost
    return beam


def _moves_that_fit(beam: list[_State], ply: int) -> list[tuple[float, str]]:
    """The distinct moves the final beam plays at one ply, cheapest first, with the cost of the best game through each."""
    best: dict[str, float] = {}
    for state in beam:
        if ply < len(state.moves):
            san = state.moves[ply][1]
            if san not in best or state.cost < best[san]:
                best[san] = state.cost
    return sorted(((cost, san) for san, cost in best.items()), key=lambda item: item[0])


_RESULT = re.compile(r"^(1-0|0-1|1/2-1/2|½-½|\*)$")


def parse_typed_moves(text: str) -> list[list[Reading]]:
    """Moves typed from a scoresheet, one reading each. A lone "?" marks a move that could not be read."""
    text = re.sub(r"\{[^}]*\}", " ", text)
    text = re.sub(r"\([^)]*\)", " ", text)
    plies: list[list[Reading]] = []
    for token in text.replace(",", " ").split():
        token = re.sub(r"^\d+\.+", "", token)
        if not token or re.fullmatch(r"\d+\.*", token) or _RESULT.match(token):
            continue
        plies.append([] if token == "?" else [Reading(token)])
    return plies
