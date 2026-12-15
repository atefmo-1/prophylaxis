"""The chess.com split: nobody is in both halves, whichever side of the board they were on."""

from tactics.chesscom_games import apart


def test_no_player_is_in_both_halves():
    games = [{"id": 1, "half": "test", "names": {"a", "shared"}}, {"id": 2, "half": "train", "names": {"b", "shared"}},
             {"id": 3, "half": "train", "names": {"b", "c"}}]
    kept = apart(games)
    assert [g["id"] for g in kept] == [1, 3]  # the training game goes; the test set keeps its size
    halves = {h: {n for g in kept if g["half"] == h for n in g["names"]} for h in ("train", "test")}
    assert not halves["train"] & halves["test"]
