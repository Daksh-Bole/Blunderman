from blunderman_vision.scoresheet import Reading, decode, distance, normalize, parse_typed_moves


def test_parse_typed_moves_strips_numbers_results_and_comments():
    plies = parse_typed_moves("1. e4 e5 2.Nf3 {a comment} Nc6 3. Bb5 ? 1-0")
    assert [p[0].text if p else None for p in plies] == ["e4", "e5", "Nf3", "Nc6", "Bb5", None]


def test_normalize_castling_and_annotations():
    assert normalize("0-0") == "O-O"
    assert normalize("o-o-o") == "O-O-O"
    assert normalize("Nf3!?") == "Nf3"
    assert normalize("0-0+") == "O-O+"


def test_handwriting_confusions_are_cheap():
    assert distance("Bb6", "Bb5") < distance("Bb2", "Bb5")
    assert distance("Nt3", "Nf3") < 1
    assert distance("cb5", "cxb5") < 0.5  # a dropped capture sign


def test_fixes_misread_moves():
    text = "1. e4 e5 2. Nt3 Nc6 3. Bb6 a6 4. Ba4 Nf6 5. 0-0 Be7 6. Re1 b5 7. Bb3 d6 8. c3 0-0 9. h3 Nb8 10. d4 Nbd7 11. c4 c6 12. cb5 ab5"
    result = decode(parse_typed_moves(text))
    assert result.complete
    assert result.movetext.startswith("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7")
    assert result.movetext.endswith("12. cxb5 axb5")
    changed = {m.ply: m.san for m in result.moves if m.changed}
    assert changed[3] == "Nf3" and changed[5] == "Bb5"


def test_unreadable_move_is_inferred_from_the_next_move():
    # Only 1...d5 makes 2. exd5 legal.
    result = decode(parse_typed_moves("1. e4 ? 2. exd5"))
    assert [m.san for m in result.moves] == ["e4", "d5", "exd5"]


def test_keeps_every_fitting_move_open_until_a_later_move_tells_them_apart():
    # Twenty replies to 1. e4 fit the next few moves equally well. Only ...Be7 and then
    # ...exd4 show that Black played 1...e5.
    text = "1. e4 ? 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. d4 exd4"
    result = decode(parse_typed_moves(text))
    assert result.moves[1].san == "e5"
    assert result.moves[1].confidence > 0.9
    assert result.movetext.endswith("9. d4 exd4")


def test_offers_the_moves_that_fit_the_rest_of_the_game_for_an_unreadable_move():
    # Nothing after the gap says whether the e-pawn went to e5 or e6.
    result = decode(parse_typed_moves("1. e4 ? 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7"))
    gap = result.moves[1]
    assert gap.san in ("e5", "e6")
    assert ("e6" if gap.san == "e5" else "e5") in gap.alternatives
    assert gap.confidence < 0.6


def test_exact_readings_are_confident_and_guesses_are_not():
    result = decode(parse_typed_moves("1. e4 e5 2. Nf3 ?"))
    assert result.moves[0].confidence > 0.8
    assert result.moves[3].confidence < 0.5


def test_uses_recognizer_probabilities():
    plies = [[Reading("e4", 0.9), Reading("e3", 0.1)], [Reading("c5", 0.55), Reading("e5", 0.45)]]
    result = decode(plies)
    assert [m.san for m in result.moves] == ["e4", "c5"]


def test_starts_from_a_position():
    result = decode(parse_typed_moves("Rd8#"), start_fen="6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1")
    assert result.moves[0].san == "Rd8#"
    assert result.movetext == "1. Rd8#"
