"""Three tactics checked on the engine's line itself: a trapped piece, a skewer and a discovered attack.

Each has an exact meaning that can be read off the moves, so it doesn't have to be guessed from a picture of the board.
These read the same cut line the model gets (planes.model_line). web/src/analysis/lineRules.ts is a port;
tests/test_line_rules.py and web/src/analysis/lineRules.test.ts check both against fixtures/line-rules.json.

All are about a piece the punisher (the side to move) wins later in the line, not with its first move.
"""

import chess
from coach.grading import VALUES, _captured, exchange
from coach.motifs import passed

from .planes import model_line

RULE_THEMES = ["trappedPiece", "skewer", "discoveredAttack"]
SLIDERS = (chess.BISHOP, chess.ROOK, chess.QUEEN)


def _value(piece: chess.Piece) -> int:
    return 99 if piece.piece_type == chess.KING else VALUES[piece.piece_type]


def wins_on(board: chess.Board, square: chess.Square) -> int:
    """The most the side to move can win by capturing on one square and trading there (0 if nothing)."""
    return max([0, *(exchange(board, m) for m in board.legal_moves
                     if m.to_square == square and board.is_capture(m) and m.promotion in (None, chess.QUEEN))])


def is_trapped(board: chess.Board, square: chess.Square) -> bool:
    """The piece of the side to move on `square` is lost: it can be won where it stands, and wherever it goes, or
    whatever it takes, more is lost than gained. A pinned piece is pinned, not trapped; a king or a pawn doesn't count."""
    piece = board.piece_at(square)
    if piece is None or piece.piece_type in (chess.PAWN, chess.KING) or board.is_pinned(board.turn, square):
        return False
    staying = passed(board)
    if staying is None or wins_on(staying, square) <= 0:
        return False
    for move in board.legal_moves:
        if move.from_square != square:
            continue
        got = _captured(board, move)
        after = board.copy(stack=False)
        after.push(move)
        if got - wins_on(after, move.to_square) >= 0:
            return False
    return True


def line_rules(board: chess.Board, line: list[chess.Move]) -> set[str]:
    """The themes found in `line`, whose first move is the side to move's."""
    line = model_line(board, line)
    at = [board.copy(stack=False)]  # at[i]: the position before move i
    for move in line:
        b = at[-1].copy(stack=False)
        b.push(move)
        at.append(b)
    found = set()
    for i in range(0, len(line), 2):
        move, before = line[i], at[i]
        if not before.is_castling(move) and any(c != move.to_square for c in at[i + 1].checkers()):
            found.add("discoveredAttack")  # a discovered check
        if i < 2 or not before.is_capture(move):
            continue
        mine, reply = line[i - 2], line[i - 1]
        # Where the captured piece stood before the reply: it may have been the piece that moved.
        was = reply.from_square if reply.to_square == move.to_square else move.to_square
        if not before.is_en_passant(move) and is_trapped(at[i - 1], was):
            found.add("trappedPiece")
        if before.piece_type_at(move.from_square) not in SLIDERS:
            continue
        path = chess.SquareSet(chess.between(move.from_square, move.to_square))
        # Discovered: the punisher's previous move opened the line this capture runs along.
        if mine.from_square in path and not at[i - 2].is_castling(mine) and reply.to_square != move.to_square:
            found.add("discoveredAttack")
        # Skewer: a more valuable piece stepped off the line, and the one behind it falls.
        behind = before.piece_at(move.to_square)
        if (reply.from_square in path and behind and exchange(before, move) > 0
                and _value(at[i - 1].piece_at(reply.from_square)) > _value(behind)):
            found.add("skewer")
    return found
