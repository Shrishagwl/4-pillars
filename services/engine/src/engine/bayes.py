"""Step 3 of the engine, version 2: a naive Bayes model that learns from labelled runs.

The v1 rules use thresholds and confidence numbers we made up. This model learns its numbers
from training runs where we know the real cause.

How it works, in three steps:

  1. Every clue is put into a few buckets, e.g. burst share becomes "<25%", "25-50%",
     "50-75%" or "75%+". Each bucketed clue is called a feature.
  2. Training counts. For each cause it counts how often every bucket showed up, which gives
     P(bucket | cause): "in power cuts, burst share was 75%+ in 70% of the examples".
  3. Scoring multiplies. For a new cluster:
         score(cause) = P(cause) x P(bucket 1 | cause) x P(bucket 2 | cause) x ...
     and the scores are scaled to add up to 1. Those are the probabilities.

"Naive" means it treats the clues as independent of each other, which is not quite true but
works well and keeps the model small enough to read: it is just a table of counts.

Two details:
  - Smoothing: we add 1 to every count, so a bucket never seen with a cause gets a small
    probability and not zero (one zero would wipe out the whole product).
  - Logs: we add log-probabilities instead of multiplying, because many small numbers
    multiplied together underflow to 0.
"""

import json
import math
from collections import Counter
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from pathlib import Path

from .clues import Clues
from .contracts import Cause, ReasonGroup
from .rules import RuleResult


def _bucket(value: float, edges: tuple[float, ...], names: tuple[str, ...]) -> str:
    """names[i] for the first edge the value is below; the last name if above all of them."""
    for edge, name in zip(edges, names, strict=False):
        if value < edge:
            return name
    return names[-1]


def _size(c: Clues) -> str:
    return _bucket(c.meter_count, (2, 6, 31), ("1", "2-5", "6-30", "31+"))


def _worst_transformer(c: Clues) -> str:
    return _bucket(c.max_transformer_share, (0.05, 0.4, 0.8), ("<5%", "5-40%", "40-80%", "80%+"))


def _spread_across(c: Clues) -> str:
    return _bucket(c.transformer_count, (2, 3), ("1 transformer", "2", "3+"))


def _burst(c: Clues) -> str:
    return _bucket(c.burst_share, (0.25, 0.5, 0.75), ("<25%", "25-50%", "50-75%", "75%+"))


def _detached(c: Clues) -> str:
    return _bucket(c.reason_shares[ReasonGroup.DETACHED], (0.01, 0.5), ("none", "<50%", "50%+"))


def _duration(c: Clues) -> str:
    return _bucket(c.spread_seconds, (30, 120), ("<30 s", "30 s-2 min", "2 min+"))


# "Not checked" means the engine didn't ask (the gateway was down, or Location Verification is
# only asked for groups of 3 meters or fewer). It says nothing about the cause, so it is scored as
# missing: left out, with the asked buckets compared only among runs where it was asked. Scoring
# it as a value leaked group size ("location not checked" = 4+ meters = looks like a network
# outage) and made confidence jump whenever an answer went missing.
MISSING = "not checked"


def _outage(c: Clues) -> str:
    if c.outage_share is None:
        return MISSING
    return _bucket(c.outage_share, (0.01, 0.5), ("not listed", "partly listed", "listed"))


def _location(c: Clues) -> str:
    if c.location_mismatch_share is None:
        return MISSING
    return "moved" if c.location_mismatch_share >= 0.5 else "in place"


# name -> (function that buckets the clue, every bucket it can return)
FEATURES = {
    "size": (_size, ("1", "2-5", "6-30", "31+")),
    "worst_transformer": (_worst_transformer, ("<5%", "5-40%", "40-80%", "80%+")),
    "spread_across": (_spread_across, ("1 transformer", "2", "3+")),
    "burst": (_burst, ("<25%", "25-50%", "50-75%", "75%+")),
    "detached": (_detached, ("none", "<50%", "50%+")),
    "duration": (_duration, ("<30 s", "30 s-2 min", "2 min+")),
    "outage": (_outage, ("not checked", "not listed", "partly listed", "listed")),
    "location": (_location, ("not checked", "in place", "moved")),
}


# How each clue reads on the dashboard. The bucket names above are for the model; an operator
# or a Telstra person shouldn't have to decode "detached = none".
CLUE_WORDS = {
    "size": {"1": "only one meter", "2-5": "2 to 5 meters", "6-30": "6 to 30 meters",
             "31+": "more than 30 meters"},
    "worst_transformer": {
        "<5%": "under 5% of any transformer's meters are silent",
        "5-40%": "5-40% of the worst-hit transformer's meters are silent",
        "40-80%": "40-80% of the worst-hit transformer's meters are silent",
        "80%+": "over 80% of the worst-hit transformer's meters are silent",
    },
    "spread_across": {"1 transformer": "all on one transformer", "2": "on 2 transformers",
                      "3+": "across 3 or more transformers"},
    "burst": {"<25%": "under 25% dropped together", "25-50%": "25-50% dropped together",
              "50-75%": "50-75% dropped together", "75%+": "over 75% dropped together"},
    "detached": {"none": "no last gasp (the power-loss signal)", "<50%": "a few last gasps",
                 "50%+": "most sent a last gasp (the power-loss signal)"},
    "duration": {"<30 s": "all dropped within 30 s",
                 "30 s-2 min": "drops spread over 30 s to 2 min",
                 "2 min+": "drops spread over more than 2 min"},
    "outage": {"not listed": "Telstra lists no outage here",
               "partly listed": "Telstra lists an outage for some of them",
               "listed": "Telstra lists an outage here"},
    "location": {"in place": "the SIM is at the meter's address", "moved": "the SIM has moved"},
}  # fmt: skip
# Only clues that make the winner at least 1.1x more likely than the runner-up are listed.
MIN_PULL = math.log(1.1)
CAUSE_NAMES = {
    Cause.POWER: "a power outage",
    Cause.NETWORK: "a network outage",
    Cause.METER_FAULT: "a meter fault",
    Cause.TAMPER: "tampering",
}


def featurise(clues: Clues, drop: Collection[str] = ()) -> dict[str, str]:
    return {name: fn(clues) for name, (fn, _) in FEATURES.items() if name not in drop}


@dataclass(frozen=True)
class NaiveBayes:
    """A trained model. Build one with `NaiveBayes.fit(...)`, not directly."""

    cause_counts: dict[Cause, int]
    # bucket_counts[cause][feature][bucket] = how many training examples
    bucket_counts: dict[Cause, dict[str, dict[str, int]]]
    dropped: tuple[str, ...] = ()
    alpha: float = 1.0  # the smoothing amount added to every count
    # Naive Bayes multiplies clues as if they were independent, so it tends to be too sure of
    # itself. Dividing the log-scores by a temperature above 1 softens that; fit_temperature
    # picks it on separate runs so that "80% sure" really is right about 80% of the time.
    temperature: float = 1.0

    @classmethod
    def fit(
        cls,
        examples: Iterable[tuple[Clues, Cause]],
        drop: Collection[str] = (),
        alpha: float = 1.0,
    ) -> "NaiveBayes":
        """Learn from (clues, real cause) pairs. `drop` leaves features out (for ablations)."""
        unknown = set(drop) - set(FEATURES)
        if unknown:
            raise ValueError(f"unknown features: {sorted(unknown)}")
        cause_counts: Counter[Cause] = Counter()
        bucket_counts = {
            cause: {name: Counter() for name in FEATURES if name not in drop} for cause in Cause
        }
        for clues, cause in examples:
            cause_counts[cause] += 1
            for name, bucket in featurise(clues, drop).items():
                bucket_counts[cause][name][bucket] += 1
        if not cause_counts:
            raise ValueError("cannot train on zero examples")
        return cls(
            cause_counts={cause: cause_counts[cause] for cause in Cause},
            bucket_counts={
                cause: {name: dict(counts) for name, counts in per_feature.items()}
                for cause, per_feature in bucket_counts.items()
            },
            dropped=tuple(sorted(drop)),
            alpha=alpha,
        )

    def _log_prior(self, cause: Cause) -> float:
        total = sum(self.cause_counts.values())
        return math.log((self.cause_counts[cause] + self.alpha) / (total + self.alpha * len(Cause)))

    def _log_likelihood(self, cause: Cause, feature: str, bucket: str) -> float:
        """log P(bucket | cause), smoothed."""
        buckets = FEATURES[feature][1]
        counts = self.bucket_counts[cause][feature]
        seen = counts.get(bucket, 0)
        total, k = self.cause_counts[cause], len(buckets)
        if MISSING in buckets:
            # P(bucket | cause, the clue was asked): drop the runs where it wasn't.
            total -= counts.get(MISSING, 0)
            k -= 1
        return math.log((seen + self.alpha) / (total + self.alpha * k))

    def _observed(self, clues: Clues) -> dict[str, str]:
        return {n: b for n, b in featurise(clues, self.dropped).items() if b != MISSING}

    def probabilities(self, clues: Clues) -> dict[Cause, float]:
        features = self._observed(clues)
        log_scores = {
            cause: self._log_prior(cause)
            + sum(self._log_likelihood(cause, name, bucket) for name, bucket in features.items())
            for cause in Cause
        }
        # Back from logs to probabilities that add up to 1. Subtracting the biggest first
        # keeps exp() away from numbers too small to represent.
        top = max(log_scores.values())
        scores = {
            cause: math.exp((value - top) / self.temperature) for cause, value in log_scores.items()
        }
        total = sum(scores.values())
        return {cause: score / total for cause, score in scores.items()}

    def with_temperature(self, temperature: float) -> "NaiveBayes":
        return NaiveBayes(
            self.cause_counts, self.bucket_counts, self.dropped, self.alpha, temperature
        )

    def fit_temperature(
        self, examples: Iterable[tuple[Clues, Cause]], grid: Iterable[float] | None = None
    ) -> "NaiveBayes":
        """The temperature with the lowest Brier score on `examples` (runs not used to count)."""
        examples = list(examples)
        if not examples:
            raise ValueError("need examples to fit a temperature")
        grid = list(grid or [round(0.5 + 0.25 * i, 2) for i in range(31)])  # 0.5 to 8

        def brier(model: "NaiveBayes") -> float:
            total = 0.0
            for clues, truth in examples:
                p = model.probabilities(clues)
                total += sum((p[c] - (1.0 if c is truth else 0.0)) ** 2 for c in Cause)
            return total / len(examples)

        return min((self.with_temperature(t) for t in grid), key=brier)

    def score(self, clues: Clues) -> RuleResult:
        """Same shape as the v1 rules return, so the rest of the engine does not care which
        one it is using."""
        probabilities = self.probabilities(clues)
        ranked = sorted(probabilities, key=probabilities.get, reverse=True)
        cause, runner_up = ranked[0], ranked[1]

        # The clues that pushed hardest towards this cause and away from the runner-up.
        features = self._observed(clues)
        pull = {
            name: self._log_likelihood(cause, name, bucket)
            - self._log_likelihood(runner_up, name, bucket)
            for name, bucket in features.items()
        }
        strongest = sorted(pull, key=pull.get, reverse=True)[:3]
        reasons = tuple(
            f"{CLUE_WORDS[name][features[name]]}: {math.exp(pull[name]):.1f}x more likely with "
            f"{CAUSE_NAMES[cause]} than {CAUSE_NAMES[runner_up]}"
            for name in strongest
            if pull[name] > MIN_PULL  # a clue that barely leans either way isn't a reason
        )
        return RuleResult(cause, probabilities[cause], probabilities, "naive-bayes", reasons)

    def to_json(self) -> str:
        return json.dumps(
            {
                "alpha": self.alpha,
                "temperature": self.temperature,
                "dropped": list(self.dropped),
                "cause_counts": {cause.value: n for cause, n in self.cause_counts.items()},
                "bucket_counts": {
                    cause.value: per_feature for cause, per_feature in self.bucket_counts.items()
                },
            },
            indent=2,
        )

    @classmethod
    def from_json(cls, text: str) -> "NaiveBayes":
        data = json.loads(text)
        return cls(
            cause_counts={Cause(name): n for name, n in data["cause_counts"].items()},
            bucket_counts={Cause(name): per for name, per in data["bucket_counts"].items()},
            dropped=tuple(data["dropped"]),
            alpha=data["alpha"],
            temperature=data.get("temperature", 1.0),
        )

    def save(self, path: Path) -> None:
        path.write_text(self.to_json() + "\n", encoding="utf-8", newline="\n")

    @classmethod
    def load(cls, path: Path) -> "NaiveBayes":
        return cls.from_json(path.read_text(encoding="utf-8"))
