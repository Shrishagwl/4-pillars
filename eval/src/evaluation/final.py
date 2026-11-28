"""The final check: held-out runs with confidence ranges, reliability, and multi-fault replays.

Held out = seeds 1000-1199 on layout 42 plus layouts 9001 and 31337, which nothing else runs.
Run it once, at the end, with `pillars-eval holdout`. Nothing here may be used to tune.
"""

import random
from collections import defaultdict
from collections.abc import Callable, Iterable, Sequence
from dataclasses import replace
from datetime import timedelta
from statistics import mean

from engine.contracts import Cause, MeterSilentEvent, reason_group
from engine.pipeline import Signals
from engine.tracker import Incident, IncidentTracker
from twin.run import RunResult

from .runner import run_batch
from .sim import SimSettings, build_grid
from .systems import EngineSystem, Outcome

HOLDOUT_SEEDS = range(1000, 1200)
HOLDOUT_LAYOUTS = (42, 9001, 31337)


def bootstrap(
    values: Sequence[float], stat: Callable[[Sequence[float]], float] = mean, n: int = 2000
) -> tuple[float, float, float]:
    """(estimate, low, high): the statistic and its 95% bootstrap range. Fixed seed, so the
    same numbers come out every time."""
    if not values:
        return (float("nan"),) * 3
    rng = random.Random(0)
    k = len(values)
    draws = sorted(stat([values[rng.randrange(k)] for _ in range(k)]) for _ in range(n))
    return stat(values), draws[int(0.025 * n)], draws[int(0.975 * n) - 1]


def quantile(q: float) -> Callable[[Sequence[float]], float]:
    def stat(xs: Sequence[float]) -> float:
        xs = sorted(xs)
        return xs[min(len(xs) - 1, int(q * len(xs)))]

    return stat


def per_kind_rows(outcomes: Iterable[Outcome], labels: dict) -> list[dict]:
    """One row per system and fault type: each metric with its 95% range."""
    groups: dict[tuple[str, str], list[Outcome]] = defaultdict(list)
    for o in outcomes:
        groups[(o.system, o.kind)].append(o)
        groups[(o.system, "all")].append(o)
    rows = []
    for (system, kind), group in sorted(groups.items()):
        times = [o.seconds_to_correct for o in group if o.seconds_to_correct is not None]
        row = {**labels, "system": system, "kind": kind, "runs": len(group)}
        for name, values, stat in (
            ("accuracy", [float(o.correct) for o in group], mean),
            ("cost", [o.cost for o in group], mean),
            ("false_dispatches", [float(o.false_dispatches) for o in group], mean),
            (
                "stuck_wrong",
                [float(not o.correct and o.predicted is not None) for o in group],
                mean,
            ),
            ("median_s", times, quantile(0.5)),
            ("p90_s", times, quantile(0.9)),
        ):
            est, low, high = bootstrap(values, stat)
            row[name], row[f"{name}_low"], row[f"{name}_high"] = est, low, high
        rows.append(row)
    return rows


def holdout(systems: Sequence[EngineSystem], layouts: Iterable[int] = HOLDOUT_LAYOUTS):
    """Every system on the held-out seeds of every held-out layout."""
    rows, outcomes = [], []
    for layout in layouts:
        settings = replace(SimSettings(), twin_seed=layout)
        batch = run_batch(systems, seeds=HOLDOUT_SEEDS, settings=settings)
        outcomes += batch
        rows += per_kind_rows(batch, {"layout": layout})
    return rows, outcomes


def reliability(outcomes: Iterable[Outcome], bins: int = 10) -> list[dict]:
    """How often the engine was right when it said it was X% sure (final verdicts)."""
    buckets: dict[int, list[Outcome]] = defaultdict(list)
    for o in outcomes:
        if o.probabilities and o.predicted is not None:
            confidence = o.probabilities[o.predicted]
            buckets[min(bins - 1, int(confidence * bins))].append(o)
    rows = []
    for b in sorted(buckets):
        group = buckets[b]
        rows.append(
            {
                "confidence": f"{b / bins:.1f}-{(b + 1) / bins:.1f}",
                "runs": len(group),
                "said": mean(o.probabilities[o.predicted] for o in group),
                "right": mean(o.correct for o in group),
            }
        )
    return rows


def replay(result: RunResult, system: EngineSystem, step_s: int = 30) -> list[Incident]:
    """Play any twin run (several faults, noise, ...) through the engine the way EngineSystem
    does for one fault, and return every incident it opened."""
    grid = build_grid(result.twin_seed)
    events = [
        MeterSilentEvent(
            eventId=f"{result.scenario}-{i}",
            subscriptionId="replay",
            msisdn=r.msisdn,
            reasonCode=r.reason_code,
            reasonGroup=reason_group(r.reason_code),
            eventTime=r.event_time,
            receivedAt=r.event_time,
        )
        for i, r in enumerate(result.loc_reports)
    ]
    start = min((i.started_at for i in result.answer_key), default=events[0].eventTime)
    start -= timedelta(minutes=5)
    end = max(e.eventTime for e in events) + timedelta(minutes=30)
    moves = {m.msisdn: m.moved_at for m in result.relocations}
    listings = [(o.suburb, o.listed_at) for o in result.outages]
    back = {d.msisdn: d.back_at for d in result.background if d.back_at}
    linger = timedelta(seconds=system.linger_s) if system.linger_s else None
    tracker = IncidentTracker(
        grid.topology, system.scorer, system.costs, system.hold_s, linger, system.split_bursts
    )

    now = start
    while now < end:
        now += timedelta(seconds=step_s)
        seen = [e for e in events if e.eventTime <= now]
        restored = {m: t for m, t in back.items() if t <= now} if system.location_restores else None
        signals = Signals(
            outage_suburbs={s for s, at in listings if at <= now},
            moved_msisdns={m for m, at in moves.items() if at <= now},
            restored=restored or None,
        )
        tracker.update(seen, now, signals)
    return [*tracker.closed, *tracker.open]


def matched(incidents: list[Incident], meter_ids: Iterable[str]) -> Incident | None:
    """The incident sharing the most meters with a fault, if any."""
    ids = set(meter_ids)
    best = max(incidents, key=lambda i: len(i.meter_ids & ids), default=None)
    return best if best is not None and best.meter_ids & ids else None


def cause_of(incidents: list[Incident], meter_ids: Iterable[str]) -> Cause | None:
    incident = matched(incidents, meter_ids)
    return incident.assessment.result.cause if incident else None


def _range(row: dict, name: str, fmt: str) -> str:
    est, low, high = row[name], row[f"{name}_low"], row[f"{name}_high"]
    if est != est:  # NaN: never right, so no times
        return "-"
    return f"{fmt.format(est)} ({fmt.format(low)}-{fmt.format(high)})"


def holdout_markdown(rows: list[dict]) -> str:
    """One table per layout: each metric with its 95% bootstrap range in brackets."""
    out = []
    for layout in sorted({r["layout"] for r in rows}):
        out.append(f"### Layout {layout} (seeds {HOLDOUT_SEEDS.start}-{HOLDOUT_SEEDS.stop - 1})\n")
        out.append(
            "| System | Fault | Accuracy | Cost/run | Wasted visits/run | Median s | p90 s |"
        )
        out.append("|---|---|---|---|---|---|---|")
        for r in (r for r in rows if r["layout"] == layout):
            out.append(
                f"| {r['system']} | {r['kind']} | {_range(r, 'accuracy', '{:.0%}')} "
                f"| {_range(r, 'cost', '${:,.0f}')} | {_range(r, 'false_dispatches', '{:.2f}')} "
                f"| {_range(r, 'median_s', '{:.0f}')} | {_range(r, 'p90_s', '{:.0f}')} |"
            )
        out.append("")
    return "\n".join(out)
