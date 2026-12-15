"""The line rules on hand-made positions, and on the fixtures the TypeScript port is checked against."""

import json
from pathlib import Path

import chess

from tactics.line_rules import is_trapped, line_rules

FIXTURES = Path(__file__).parent / "fixtures" / "line-rules.json"


def rules(fen: str, line: str) -> set[str]:
    return line_rules(chess.Board(fen), [chess.Move.from_uci(u) for u in line.split()])


def test_skewer_needs_the_more_valuable_piece_in_front():
    assert "skewer" in rules("4r3/8/8/4k3/8/8/8/1R5K w - - 0 1", "b1e1 e5d6 e1e8")
    assert "skewer" not in rules("4k3/8/8/4r3/8/8/8/1R5K w - - 0 1", "b1e1 e5a5 e1e8")


def test_discovered_check():
    assert rules("4k3/8/8/8/4N3/8/q7/4R1K1 w - - 0 1", "e4c3 e8d8 c3a2") >= {"discoveredAttack"}


def test_trapped_piece():
    # The old beginner trap: a bishop took on a2 and b3 shut the way out.
    shut_in = chess.Board("6k1/5ppp/8/8/8/1P6/bRK2PPP/8 b - - 0 1")
    assert is_trapped(shut_in, chess.A2)  # Bxb3+ gets a pawn back for the bishop: still lost
    assert not is_trapped(chess.Board("6k1/5ppp/8/8/8/1P6/b1K2PPP/8 b - - 0 1"), chess.A2)  # nothing attacks it yet
    assert not is_trapped(chess.Board("6k1/5ppp/8/8/8/8/bRK2PPP/8 b - - 0 1"), chess.A2)  # it can walk out


def test_fixtures():
    cases = json.loads(FIXTURES.read_text())
    assert {t for c in cases for t in c["rules"]} == {"trappedPiece", "skewer", "discoveredAttack"}
    for c in cases:
        assert sorted(rules(c["fen"], " ".join(c["line"]))) == c["rules"], c["fen"]
