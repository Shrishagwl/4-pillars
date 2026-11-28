"""The engine's steps in one call: events -> clusters -> clues -> cause -> action.

Pure Python with no network or database, so the evaluation can run it thousands of times.
"""

from collections.abc import Callable, Collection, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime

from .clues import Clues, compute_clues
from .clustering import Cluster, cluster_silent_meters
from .contracts import MeterSilentEvent
from .decision import DEFAULT_COSTS, Costs, Decision, choose_action, hold_lone_meters
from .rules import RuleResult, score_v1
from .topology import Topology

# Anything that turns clues into a cause with probabilities: the v1 rules or the v2 model.
Scorer = Callable[[Clues], RuleResult]


@dataclass(frozen=True, slots=True)
class Signals:
    """What the engine knows at one moment besides the LoC events. None = not known."""

    # Network Availability: suburbs with a current outage.
    outage_suburbs: Collection[str] | None = None
    # Location Verification: SIMs that are not at their meter's address.
    moved_msisdns: Collection[str] | None = None
    # The next two do not exist in Telstra's API today. They are the two changes we propose,
    # and the evaluation switches them on to measure how much they would help.
    outage_msisdns: Collection[str] | None = None  # exact SIMs inside a listed outage area
    restored: Mapping[str, datetime] | None = None  # msisdn -> when it came back online


@dataclass(frozen=True, slots=True)
class Assessment:
    cluster: Cluster
    clues: Clues
    result: RuleResult
    decision: Decision


def assess(
    events: Iterable[MeterSilentEvent],
    topology: Topology,
    now: datetime,
    outage_suburbs: Collection[str] | None = None,
    *,
    signals: Signals | None = None,
    scorer: Scorer = score_v1,
    costs: Costs = DEFAULT_COSTS,
    hold_s: float | None = None,
    split_bursts: bool = False,
) -> list[Assessment]:
    """One assessment per cluster of meters that went silent in the 15 minutes before `now`.

    Pass either `outage_suburbs` on its own (the common case) or a full `signals`.
    """
    signals = signals or Signals(outage_suburbs=outage_suburbs)
    return [
        assess_cluster(cluster, topology, signals, scorer, costs, now=now, hold_s=hold_s)
        for cluster in cluster_silent_meters(
            events, topology, now, restored=signals.restored, split_bursts=split_bursts
        )
    ]


def assess_cluster(
    cluster: Cluster,
    topology: Topology,
    signals: Signals,
    scorer: Scorer = score_v1,
    costs: Costs = DEFAULT_COSTS,
    now: datetime | None = None,
    hold_s: float | None = None,
) -> Assessment:
    """Clues, cause and action for one cluster, with what the APIs say right now.
    `hold_s` holds visits to small, new clusters (see decision.hold_lone_meters)."""
    clues = compute_clues(
        cluster,
        topology,
        signals.outage_suburbs,
        outage_msisdns=signals.outage_msisdns,
        moved_msisdns=signals.moved_msisdns,
    )
    result = scorer(clues)
    decision = choose_action(result.probabilities, cluster.size, costs)
    if hold_s is not None and now is not None:
        age_s = (now - cluster.members[0].silent_at).total_seconds()
        moved = bool(clues.location_mismatch_share)
        decision = hold_lone_meters(decision, cluster.size, age_s, moved, hold_s)
    return Assessment(cluster, clues, result, decision)
