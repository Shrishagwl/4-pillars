"""Step 3 of the engine, version 4: logistic regression on the same clues as the v3 model.

Why not naive Bayes any more: naive Bayes multiplies its clues as if each one were separate
evidence. Several of ours say nearly the same thing (how many meters, how many transformers,
how much of the worst transformer is dark), so it counted the same evidence two or three times
and said 99.99% where it had no right to. A temperature softened that, but only for every
verdict at once.

Logistic regression learns all the clue weights together. If two clues carry the same
information, it splits the credit between them instead of counting both. It is trained to give
honest probabilities (it minimises log loss), and an L2 penalty keeps any single weight from
running away, so one odd clue can't make it certain.

How it works:
  1. The clues are bucketed exactly as in bayes.py, and each (clue, bucket) pair is a 0/1
     input. A clue that wasn't checked (Outage API, Location Verification) is all zeros, so it
     simply says nothing.
  2. Each cause has a weight per input plus a bias. score(cause) = bias + the weights of the
     inputs that are on.
  3. Softmax turns the four scores into probabilities that add up to 1.

Training is plain gradient descent in Python (no numpy in the engine image). The bucketed
inputs repeat a lot, so identical rows are merged first and training takes a few seconds.
The L2 strength is picked on separate calibration runs, the same way v3 picked its temperature.

Reasons on the dashboard: for the winning cause and the runner-up, a clue's weight difference
is a log odds ratio, so exp(difference) reads as "N x more likely with X than with Y", the same
wording the v3 model used.
"""

import json
import math
from collections import Counter
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from pathlib import Path

from .bayes import CAUSE_NAMES, CLUE_WORDS, FEATURES, MIN_PULL, MISSING, featurise
from .clues import Clues
from .contracts import Cause
from .rules import RuleResult

CAUSES = tuple(Cause)


def inputs(clues: Clues, drop: Collection[str] = ()) -> tuple[str, ...]:
    """The 0/1 inputs that are on, as "feature=bucket" names. Unchecked clues give none."""
    return tuple(
        f"{name}={bucket}" for name, bucket in featurise(clues, drop).items() if bucket != MISSING
    )


def _softmax(scores: dict[Cause, float]) -> dict[Cause, float]:
    top = max(scores.values())
    exps = {c: math.exp(s - top) for c, s in scores.items()}
    total = sum(exps.values())
    return {c: e / total for c, e in exps.items()}


@dataclass(frozen=True)
class LogisticRegression:
    """A trained model. Build one with `LogisticRegression.fit(...)`, not directly."""

    # weights[cause][input name]; inputs never seen in training have weight 0
    weights: dict[Cause, dict[str, float]]
    bias: dict[Cause, float]
    l2: float = 1.0
    dropped: tuple[str, ...] = ()

    @classmethod
    def fit(
        cls,
        examples: Iterable[tuple[Clues, Cause]],
        l2: float = 1.0,
        drop: Collection[str] = (),
        steps: int = 600,
        learning_rate: float = 0.5,
    ) -> "LogisticRegression":
        """Learn from (clues, real cause) pairs. `l2` is the penalty on the weights."""
        unknown = set(drop) - set(FEATURES)
        if unknown:
            raise ValueError(f"unknown features: {sorted(unknown)}")
        rows: Counter[tuple[tuple[str, ...], Cause]] = Counter()
        for clues, cause in examples:
            rows[(inputs(clues, drop), cause)] += 1
        n = sum(rows.values())
        if n == 0:
            raise ValueError("cannot train on zero examples")
        names = sorted({name for (on, _), _count in rows.items() for name in on})
        weights = {c: dict.fromkeys(names, 0.0) for c in CAUSES}
        # Start the bias at the log of how common each cause is, so training starts sensible.
        counts = Counter()
        for (_, cause), count in rows.items():
            counts[cause] += count
        bias = {c: math.log((counts[c] + 1) / (n + len(CAUSES))) for c in CAUSES}

        # Full-batch gradient descent with Adagrad step sizes (each weight slows down on its own
        # as its gradients add up), which converges without tuning a schedule.
        grad_sq = {c: dict.fromkeys(names, 1e-8) for c in CAUSES}
        bias_sq = dict.fromkeys(CAUSES, 1e-8)
        for _ in range(steps):
            grad = {c: dict.fromkeys(names, 0.0) for c in CAUSES}
            grad_bias = dict.fromkeys(CAUSES, 0.0)
            for (on, truth), count in rows.items():
                scores = {c: bias[c] + sum(weights[c][name] for name in on) for c in CAUSES}
                probs = _softmax(scores)
                for c in CAUSES:
                    error = count * (probs[c] - (1.0 if c is truth else 0.0)) / n
                    grad_bias[c] += error
                    for name in on:
                        grad[c][name] += error
            for c in CAUSES:
                for name in names:
                    g = grad[c][name] + l2 * weights[c][name] / n
                    grad_sq[c][name] += g * g
                    weights[c][name] -= learning_rate * g / math.sqrt(grad_sq[c][name])
                bias_sq[c] += grad_bias[c] ** 2
                bias[c] -= learning_rate * grad_bias[c] / math.sqrt(bias_sq[c])
        return cls(weights, bias, l2, tuple(sorted(drop)))

    @classmethod
    def fit_l2(
        cls,
        examples: Iterable[tuple[Clues, Cause]],
        calibration: Iterable[tuple[Clues, Cause]],
        grid: Iterable[float] = (0.01, 0.03, 0.1, 0.3, 1.0, 3.0, 10.0, 30.0),
        drop: Collection[str] = (),
    ) -> "LogisticRegression":
        """Train once per L2 strength and keep the one with the lowest Brier score on
        `calibration` (runs not used to train)."""
        examples, calibration = list(examples), list(calibration)
        if not calibration:
            raise ValueError("need calibration examples to pick the L2 strength")
        models = [cls.fit(examples, l2=value, drop=drop) for value in grid]
        return min(models, key=lambda m: m.brier(calibration))

    def _scores(self, on: Iterable[str]) -> dict[Cause, float]:
        on = tuple(on)
        return {
            c: self.bias[c] + sum(self.weights[c].get(name, 0.0) for name in on) for c in CAUSES
        }

    def probabilities(self, clues: Clues) -> dict[Cause, float]:
        return _softmax(self._scores(inputs(clues, self.dropped)))

    def brier(self, examples: Iterable[tuple[Clues, Cause]]) -> float:
        examples = list(examples)
        total = 0.0
        for clues, truth in examples:
            p = self.probabilities(clues)
            total += sum((p[c] - (1.0 if c is truth else 0.0)) ** 2 for c in CAUSES)
        return total / len(examples)

    def score(self, clues: Clues) -> RuleResult:
        """Same shape as the v1 rules and the v3 model return."""
        probabilities = self.probabilities(clues)
        ranked = sorted(probabilities, key=probabilities.get, reverse=True)
        cause, runner_up = ranked[0], ranked[1]
        buckets = {n: b for n, b in featurise(clues, self.dropped).items() if b != MISSING}
        pull = {
            name: self.weights[cause].get(f"{name}={bucket}", 0.0)
            - self.weights[runner_up].get(f"{name}={bucket}", 0.0)
            for name, bucket in buckets.items()
        }
        strongest = sorted(pull, key=pull.get, reverse=True)[:3]
        reasons = tuple(
            f"{CLUE_WORDS[name][buckets[name]]}: {math.exp(pull[name]):.1f}x more likely with "
            f"{CAUSE_NAMES[cause]} than {CAUSE_NAMES[runner_up]}"
            for name in strongest
            if pull[name] > MIN_PULL
        )
        return RuleResult(
            cause, probabilities[cause], probabilities, "logistic-regression", reasons
        )

    def to_json(self) -> str:
        return json.dumps(
            {
                "kind": "logistic-regression",
                "l2": self.l2,
                "dropped": list(self.dropped),
                "bias": {c.value: round(b, 6) for c, b in self.bias.items()},
                "weights": {
                    c.value: {name: round(w, 6) for name, w in sorted(per.items())}
                    for c, per in self.weights.items()
                },
            },
            indent=2,
        )

    @classmethod
    def from_json(cls, text: str) -> "LogisticRegression":
        data = json.loads(text)
        return cls(
            weights={Cause(c): dict(per) for c, per in data["weights"].items()},
            bias={Cause(c): b for c, b in data["bias"].items()},
            l2=data["l2"],
            dropped=tuple(data["dropped"]),
        )

    def save(self, path: Path) -> None:
        path.write_text(self.to_json() + "\n", encoding="utf-8", newline="\n")

    @classmethod
    def load(cls, path: Path) -> "LogisticRegression":
        return cls.from_json(path.read_text(encoding="utf-8"))
