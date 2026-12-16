import chess
import cv2
import numpy as np
from fastapi.testclient import TestClient

from blunderman_vision import CLASSES
from blunderman_vision.api import app
from blunderman_vision.board import BoardRecognizer, _make_legal
from tests.conftest import svg_board

client = TestClient(app)


def test_make_legal_keeps_one_king_and_moves_pawns_off_the_back_rank():
    probs = np.full((64, len(CLASSES)), 0.01)
    probs[:, 0] = 0.9
    wk, bk, wp, wq = CLASSES.index("wK"), CLASSES.index("bK"), CLASSES.index("wP"), CLASSES.index("wQ")
    probs[[60, 61, 4, 1], 0] = 0.05  # these squares are clearly occupied
    probs[60, wk] = 0.95  # e1
    probs[61, wk] = 0.80  # f1: a second, weaker white king
    probs[61, wq] = 0.6
    probs[4, bk] = 0.9  # e8
    probs[1, wp] = 0.95  # b8: a pawn on the last rank
    probs[1, wq] = 0.5
    classes = probs.argmax(axis=1)
    fixed, notes = _make_legal(probs, classes)
    assert fixed[60] == wk and fixed[61] == wq and fixed[1] == wq
    assert len(notes) == 2


def test_make_legal_never_puts_both_missing_kings_on_one_square():
    # No square looks like a king, and the same square is the likeliest king of either colour.
    probs = np.full((64, len(CLASSES)), 0.01)
    probs[:, 0] = 0.9
    probs[9, CLASSES.index("wK")] = probs[9, CLASSES.index("bK")] = 0.05
    classes = probs.argmax(axis=1)
    fixed, notes = _make_legal(probs, classes)
    kings = {int(i): CLASSES[c] for i, c in enumerate(fixed) if CLASSES[c] in ("wK", "bK")}
    assert sorted(kings.values()) == ["bK", "wK"]
    assert len(notes) == 2


def test_recognizes_a_rendered_position(needs_model):
    board = chess.Board("r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4")
    result = BoardRecognizer().recognize(svg_board(board, size=400))
    assert result.placement == board.board_fen()
    assert result.flipped is False
    assert "K" in result.fen.split(" ")[2]


def test_detects_a_board_shown_from_blacks_side(needs_model):
    board = chess.Board()
    result = BoardRecognizer().recognize(svg_board(board, size=400, orientation=chess.BLACK))
    assert result.flipped is True
    assert result.placement == board.board_fen()


def test_health():
    assert client.get("/health").json()["ok"] is True


def test_board_endpoint(needs_model):
    board = chess.Board("8/5pk1/6p1/8/3Q4/8/5PPP/6K1 b - - 0 40")
    ok, png = cv2.imencode(".png", svg_board(board, size=360))
    response = client.post("/board", files={"image": ("board.png", png.tobytes(), "image/png")})
    assert response.status_code == 200
    body = response.json()
    assert body["placement"] == board.board_fen()
    assert body["mode"] == "screenshot"
    assert len(body["squares"]) == 64


def test_board_endpoint_rejects_non_images():
    response = client.post("/board", files={"image": ("notes.txt", b"not an image", "text/plain")})
    assert response.status_code == 400
    assert "image" in response.json()["error"]


def test_decode_endpoint():
    response = client.post("/scoresheet/decode", json={"text": "1. e4 e5 2. Nt3 Nc6 3. Bb6"})
    body = response.json()
    assert response.status_code == 200
    assert body["movetext"] == "1. e4 e5 2. Nf3 Nc6 3. Bb5"
    assert [m["ply"] for m in body["moves"] if m["changed"]] == [3, 5]


def test_decode_endpoint_needs_moves():
    assert client.post("/scoresheet/decode", json={}).status_code == 400


def test_handwriting_from_photos_is_not_offered_yet():
    response = client.post("/scoresheet")
    assert response.status_code == 501
