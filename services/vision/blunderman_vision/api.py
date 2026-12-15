"""HTTP API for the vision service. The Blunderman server forwards scan requests here."""

from __future__ import annotations

import json
from functools import lru_cache

import chess
import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import __version__
from .board import BoardRecognizer, Recognition
from .locate import BoardBox, find_board
from .photo import find_board_corners, warp_board
from .scoresheet import Reading, decode, parse_typed_moves

MAX_UPLOAD = 10 * 1024 * 1024

app = FastAPI(title="Blunderman vision", version=__version__)


@app.exception_handler(HTTPException)
async def http_error(_request: Request, error: HTTPException) -> JSONResponse:
    return JSONResponse({"error": error.detail}, status_code=error.status_code)


@lru_cache(maxsize=1)
def recognizer() -> BoardRecognizer:
    return BoardRecognizer()


def _payload(result: Recognition, mode: str) -> dict:
    return {
        "fen": result.fen,
        "placement": result.placement,
        "flipped": result.flipped,
        "mode": mode,
        "box": {"x": result.box.x, "y": result.box.y, "size": result.box.size, "method": result.box.method},
        "squares": [{"square": s.square, "piece": s.piece, "confidence": round(s.confidence, 3)} for s in result.squares],
        "lowConfidence": result.low_confidence,
        "warnings": result.warnings,
    }


@app.get("/health")
def health() -> dict:
    return {"ok": True, "version": __version__}


@app.post("/board")
async def board(
    image: UploadFile = File(...),
    mode: str = Form("auto"),
    corners: str | None = Form(None),
) -> dict:
    """A screenshot or photo of a board in, the position out, with a confidence for every square."""
    data = await image.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "Images must be under 10 MB.")
    picture = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if picture is None:
        raise HTTPException(400, "That file is not an image we can read. Use a PNG or JPEG.")
    if mode not in ("auto", "screenshot", "photo"):
        raise HTTPException(400, "mode must be auto, screenshot or photo")

    if corners:
        try:
            points = np.array(json.loads(corners), dtype=np.float32).reshape(4, 2)
        except (ValueError, TypeError) as error:
            raise HTTPException(400, "corners must be four [x, y] points") from error
        flat = warp_board(picture, points)
        return _payload(recognizer().recognize(flat, BoardBox(0, 0, flat.shape[0], "corners")), "photo")

    if mode in ("auto", "screenshot"):
        try:
            return _payload(recognizer().recognize(picture, find_board(picture)), "screenshot")
        except ValueError as error:
            if mode == "screenshot":
                raise HTTPException(422, str(error)) from error
    found = find_board_corners(picture)
    if found is None:
        raise HTTPException(422, "Could not find the board's corners. Drag the four corners onto the board and try again.")
    flat = warp_board(picture, found)
    payload = _payload(recognizer().recognize(flat, BoardBox(0, 0, flat.shape[0], "photo-corners")), "photo")
    payload["corners"] = found.round(1).tolist()
    return payload


class ReadingIn(BaseModel):
    text: str
    probability: float = Field(1.0, ge=0, le=1)


class DecodeIn(BaseModel):
    text: str | None = Field(None, max_length=20_000, description="Moves typed from a scoresheet")
    plies: list[list[ReadingIn]] | None = Field(None, max_length=600, description="Recognizer guesses for each ply")
    startFen: str | None = None


@app.post("/scoresheet/decode")
def decode_scoresheet(body: DecodeIn) -> dict:
    """Guesses for each move in, the most likely legal game out."""
    if body.plies:
        plies = [[Reading(r.text, r.probability) for r in ply] for ply in body.plies]
    elif body.text:
        plies = parse_typed_moves(body.text)
    else:
        raise HTTPException(400, "Send the moves as text, or recognizer guesses as plies.")
    if not plies:
        raise HTTPException(400, "No moves found.")
    if body.startFen:
        try:
            chess.Board(body.startFen)
        except ValueError as error:
            raise HTTPException(400, f"Invalid start position: {error}") from error
    result = decode(plies, body.startFen)
    return {
        "moves": [
            {
                "ply": m.ply,
                "san": m.san,
                "uci": m.uci,
                "readings": m.readings,
                "changed": m.changed,
                "confidence": m.confidence,
                "alternatives": m.alternatives,
            }
            for m in result.moves
        ],
        "movetext": result.movetext,
        "complete": result.complete,
        "finalFen": result.final_fen,
    }


@app.post("/scoresheet")
def read_scoresheet() -> JSONResponse:
    return JSONResponse(
        {"error": "Reading handwriting from photos is not available yet. Type the moves from your scoresheet instead; misread and illegal moves are fixed for you."},
        status_code=501,
    )
