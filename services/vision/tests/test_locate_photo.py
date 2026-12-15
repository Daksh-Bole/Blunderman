import chess
import cv2
import numpy as np
import pytest

from blunderman_vision.locate import find_board, locate_board
from blunderman_vision.photo import find_board_corners, order_corners, warp_board
from tests.conftest import svg_board


def test_finds_a_board_inside_a_page():
    board = svg_board(chess.Board("r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4"), size=400)
    page = np.full((620, 900, 3), 238, np.uint8)
    cv2.rectangle(page, (20, 20), (300, 60), (40, 90, 160), -1)
    cv2.putText(page, "Analysis board", (520, 120), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (30, 30, 30), 2)
    page[110:510, 60:460] = board
    box = locate_board(page)
    assert box is not None
    assert abs(box.x - 60) <= 3 and abs(box.y - 110) <= 3 and abs(box.size - 400) <= 5


def test_ignores_the_coordinate_border():
    board = svg_board(chess.Board(), size=420, coordinates=True)
    box = find_board(board)
    assert box.method == "grid"
    # python-chess draws a 15 px margin per 400 px for coordinates; the grid itself is inside it
    assert box.x > 5 and box.size < 420


def test_falls_back_to_the_whole_image_for_a_cropped_board():
    empty = np.zeros((300, 300, 3), np.uint8)
    empty[:] = (181, 136, 99)
    box = find_board(empty)
    assert (box.x, box.y, box.size, box.method) == (0, 0, 300, "whole-image")


def test_rejects_images_without_a_board():
    with pytest.raises(ValueError):
        find_board(np.full((200, 500, 3), 128, np.uint8))


def test_order_corners():
    points = np.array([[90, 10], [10, 90], [10, 10], [90, 90]], np.float32)
    assert order_corners(points).tolist() == [[10, 10], [90, 10], [90, 90], [10, 90]]


def test_finds_and_flattens_a_board_photographed_at_an_angle():
    board = svg_board(chess.Board(), size=400)
    canvas = np.full((700, 800, 3), (40, 60, 70), np.uint8)
    source = np.float32([[0, 0], [400, 0], [400, 400], [0, 400]])
    target = np.float32([[180, 120], [620, 150], [650, 600], [140, 560]])
    matrix = cv2.getPerspectiveTransform(source, target)
    warped = cv2.warpPerspective(board, matrix, (800, 700))
    mask = cv2.warpPerspective(np.full((400, 400), 255, np.uint8), matrix, (800, 700))
    canvas[mask > 0] = warped[mask > 0]

    corners = find_board_corners(canvas)
    assert corners is not None
    assert np.abs(corners - target).max() < 12
    flat = warp_board(canvas, corners, size=256)
    assert flat.shape == (256, 256, 3)
