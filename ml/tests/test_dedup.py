from tactics.dedup import position_key, puzzle_key


def test_position_key_ignores_move_counters():
    a = "2r3k1/Q4ppp/p3p3/1p2q3/8/P3P2P/1PPrN3/5RK1 w - - 1 25"
    b = "2r3k1/Q4ppp/p3p3/1p2q3/8/P3P2P/1PPrN3/5RK1 w - - 0 40"
    assert position_key(a) == position_key(b)


def test_position_key_keeps_side_castling_and_en_passant():
    base = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
    assert position_key(base) != position_key(base.replace(" w ", " b "))
    assert position_key(base) != position_key(base.replace("KQkq", "Kkq"))
    assert position_key(base) != position_key(base.replace(" - 0", " e6 0"))


def test_puzzle_key_includes_the_solution():
    fen = "2r3k1/Q4ppp/p3p3/1p2q3/8/P3P2P/1PPrN3/5RK1 w - - 1 25"
    assert puzzle_key({"fen": fen, "line": ["a7f7", "g8h8"]}) != puzzle_key({"fen": fen, "line": ["a7a6"]})
