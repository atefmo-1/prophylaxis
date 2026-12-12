"""Duplicate positions across the splits, and whether the test score holds without them.

The split is grouped by source game, so no game is in two splits. Two different games can still reach the same
position after the same mistake (a common opening trap, say), and then the model may have seen a test puzzle's
position in training. This counts those overlaps and scores every model again on the test puzzles whose position
appears in neither train nor val, at the thresholds already chosen on validation.
"""

import json
from pathlib import Path

import numpy as np

from .dataset import THEMES
from .fetch import DATA
from .metrics import labels, per_theme, from_sets
from .rules import RULE_THEMES, predict

RESULTS = Path(__file__).resolve().parent.parent / "results"


def position_key(fen: str) -> str:
    """The position itself: pieces, side to move, castling and en passant; not the move counters."""
    return " ".join(fen.split()[:4])


def puzzle_key(ex: dict) -> str:
    """The position and the whole solution: the same puzzle twice."""
    return position_key(ex["fen"]) + " | " + " ".join(ex["line"])


def _read(split: str) -> list[dict]:
    with (DATA / "puzzles" / f"{split}.jsonl").open() as f:
        return [json.loads(line) for line in f]


def _keys(path: Path, key) -> set[str]:
    out = set()
    with path.open() as f:
        for line in f:
            out.add(key(json.loads(line)))
    return out


def _macro(scores: dict, themes: list[str] = THEMES) -> float:
    return float(np.mean([scores[t]["f1"] for t in themes]))


def _threshold(prob: np.ndarray, thresholds: dict) -> np.ndarray:
    return (prob >= np.array([thresholds[t] for t in THEMES], np.float32)).astype(np.uint8)


def run() -> dict:
    test = _read("test")
    train_pos = _keys(DATA / "puzzles" / "train.jsonl", lambda e: position_key(e["fen"]))
    val_pos = _keys(DATA / "puzzles" / "val.jsonl", lambda e: position_key(e["fen"]))
    train_puz = _keys(DATA / "puzzles" / "train.jsonl", puzzle_key)

    test_pos = [position_key(e["fen"]) for e in test]
    in_train = np.array([k in train_pos for k in test_pos])
    in_val = np.array([k in val_pos for k in test_pos])
    same_puzzle = np.array([puzzle_key(e) in train_puz for e in test])
    unseen = ~(in_train | in_val)

    r = DATA / "results"
    onnx = json.loads((r / "onnx.json").read_text())
    lgbm = json.loads((r / "lgbm.json").read_text())
    y = labels(test)
    preds = {
        "cnn_int8": _threshold(np.load(r / "onnx-int8-test-prob.npy"), onnx["int8"]["thresholds"]),
        "lgbm": _threshold(np.load(r / "lgbm-test-prob.npy"), lgbm["thresholds"]),
        "rules": from_sets([predict(e) for e in test]),
    }

    subsets = {"all": np.ones(len(test), bool), "unseen": unseen, "seen": ~unseen}
    scores = {}
    for name, mask in subsets.items():
        scores[name] = {"n": int(mask.sum())}
        for model, pred in preds.items():
            per = per_theme(y[mask], pred[mask])
            scores[name][model] = {"macro_f1": _macro(per), "macro_f1_rule_themes": _macro(per, RULE_THEMES),
                                   "themes": per}
    # The cached probabilities must reproduce the published test score, or the rows are misaligned.
    published = float(np.mean([onnx["int8"]["test"][t]["f1"] for t in THEMES]))
    assert abs(scores["all"]["cnn_int8"]["macro_f1"] - published) < 1e-9, "cached probabilities don't match"

    result = {
        "test": len(test),
        "test_position_in_train": int(in_train.sum()),
        "test_position_in_val": int(in_val.sum()),
        "test_position_in_train_or_val": int((~unseen).sum()),
        "test_same_puzzle_in_train": int(same_puzzle.sum()),
        "train_positions": len(train_pos),
        "scores": scores,
    }
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "dedup.json").write_text(json.dumps(result, indent=1))
    _write_md(result)
    return result


def _write_md(result: dict) -> None:
    s = result["scores"]
    n = result["test"]
    lines = [
        "# Duplicate positions across the puzzle splits",
        "",
        f"Test split: {n:,} puzzles. A position is the board, side to move, castling and en passant.",
        "",
        f"- Test puzzles whose position is also in train: {result['test_position_in_train']:,} "
        f"({result['test_position_in_train'] / n:.1%})",
        f"- … also in val: {result['test_position_in_val']:,}",
        f"- … in train or val: {result['test_position_in_train_or_val']:,} "
        f"({result['test_position_in_train_or_val'] / n:.1%})",
        f"- Test puzzles identical to a train puzzle (same position and solution): "
        f"{result['test_same_puzzle_in_train']:,}",
        "",
        "| Test puzzles | n | Rules | LightGBM | CNN int8 (shipped) |",
        "|---|---:|---:|---:|---:|",
    ]
    for name, label in (("all", "All"), ("unseen", "Position in neither train nor val"), ("seen", "Position seen")):
        lines.append(f"| {label} | {s[name]['n']:,} | {s[name]['rules']['macro_f1']:.3f} | "
                     f"{s[name]['lgbm']['macro_f1']:.3f} | {s[name]['cnn_int8']['macro_f1']:.3f} |")
    lines += ["", "Macro F1 over all 15 themes, at the thresholds chosen on validation.", "",
              "| Theme | n (unseen) | CNN int8, all | CNN int8, unseen |", "|---|---:|---:|---:|"]
    for t in THEMES:
        lines.append(f"| {t} | {s['unseen']['cnn_int8']['themes'][t]['support']:,} | "
                     f"{s['all']['cnn_int8']['themes'][t]['f1']:.3f} | {s['unseen']['cnn_int8']['themes'][t]['f1']:.3f} |")
    (RESULTS / "dedup.md").write_text("\n".join(lines) + "\n")
