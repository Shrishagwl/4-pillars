"""v3 (naive Bayes) against v4 (logistic regression), each trained on clean or messy runs.

The question: is the engine's confidence honest? Every model is tested on the same development
seeds twice, once with the twin's default settings (clean) and once with messy runs (see
sim.py), so a model that only looks good on the data it was trained like is easy to spot. A
third test set adds look-alikes (stress test, never trained on).

Columns:
  accuracy      final verdict right
  brier         mean squared error of the probabilities (lower is better; 0 = perfect)
  calibration   expected calibration error: the gap between "said X% sure" and "was right X%
                of the time", averaged over the verdicts (lower is better)
  said 99%+     share of final verdicts at 99% or more
  cost / run    what the recommended actions cost (docs/decision-costs.md)
"""

from collections.abc import Iterable

from .final import reliability
from .metrics import summarise
from .runner import run_batch
from .sim import SimSettings
from .training import train_v3, train_v4, v3_system, v4_system

CLEAN = SimSettings()
MESSY = SimSettings(messy=True)
# Stress test: messy runs plus look-alikes (a network outage that looks like a power cut, and so
# on). Only tested on, never trained on; see sim.py.
STRESS = SimSettings(messy=True, lookalikes=True)


def calibration_error(outcomes) -> float:
    rows = reliability(outcomes)
    total = sum(r["runs"] for r in rows)
    return sum(r["runs"] * abs(r["said"] - r["right"]) for r in rows) / total if total else 0.0


def compare(seeds: Iterable[int]) -> list[dict]:
    seeds = list(seeds)
    systems = []
    for trained_on, settings in (("clean", CLEAN), ("messy", MESSY)):
        systems.append(v3_system(train_v3(settings), name=f"v3 NB, trained {trained_on}"))
        systems.append(v4_system(train_v4(settings), name=f"v4 LR, trained {trained_on}"))
    rows = []
    for tested_on, settings in (
        ("clean", CLEAN),
        ("messy", MESSY),
        ("messy + look-alikes", STRESS),
    ):
        outcomes = run_batch(systems, seeds=seeds, settings=settings)
        for system in systems:
            mine = [o for o in outcomes if o.system == system.name]
            summary = summarise(mine)
            sure = [o for o in mine if o.probabilities and o.predicted is not None]
            rows.append(
                {
                    "model": system.name,
                    "tested on": tested_on,
                    "accuracy": round(summary.accuracy, 3),
                    "brier": round(summary.brier, 3),
                    "calibration": round(calibration_error(mine), 3),
                    "said 99%+": round(
                        sum(o.probabilities[o.predicted] >= 0.99 for o in sure) / max(len(sure), 1),
                        3,
                    ),
                    "cost / run": round(summary.cost_per_run),
                    "false dispatches / run": round(summary.false_dispatches_per_run, 2),
                }
            )
    return rows
