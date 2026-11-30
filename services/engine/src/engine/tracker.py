"""Step 6 of the engine: keep incidents alive between runs and record why a verdict changed.

`assess` is a snapshot: give it the events so far and it tells you what it sees right now. Run
it again a minute later and it knows nothing about the minute before. The tracker is the
memory on top: it gives each incident an id that stays the same as the cluster grows, and it
keeps a history line every time the cause, the action or the confidence changes.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from .clustering import DEFAULT_WINDOW
from .contracts import Action, Cause, MeterSilentEvent, Verdict
from .decision import DEFAULT_COSTS, Costs
from .evidence import to_verdict
from .pipeline import Assessment, Scorer, Signals, assess, assess_cluster
from .rules import score_v1
from .topology import Topology

# How long an incident whose meters are still dark stays open after they age out of the
# 15-minute window (engine v3). Long enough for a moved SIM to show up (5-30 min in the twin).
DEFAULT_LINGER = timedelta(minutes=45)
# Close reason for an incident whose meters all ended up in another one: a few early drops of an
# outage, before it was big enough to be one cluster. Not a real incident, so the dashboard's
# list leaves these out (store.latest_verdicts).
MERGED_REASON = "merged into a bigger incident"


@dataclass(frozen=True, slots=True)
class Change:
    at: datetime
    cause: Cause
    confidence: float
    action: Action
    why: str


@dataclass(slots=True)
class Incident:
    incident_id: str
    opened_at: datetime
    assessment: Assessment
    history: list[Change] = field(default_factory=list)
    closed_at: datetime | None = None
    close_reason: str | None = None  # plain English, shown on the dashboard

    @property
    def first_action_at(self) -> datetime | None:
        """When the engine first recommended doing something other than waiting (None while it
        is still holding). A held meter gets a verdict straight away, so the first verdict time
        alone says nothing about how long the operator waited for a recommendation."""
        return next((c.at for c in self.history if c.action is not Action.HOLD_AND_RECHECK), None)

    @property
    def meter_ids(self) -> frozenset[str]:
        return frozenset(m.meter.meter_id for m in self.assessment.cluster.members)

    def verdict(self, now: datetime) -> Verdict:
        a = self.assessment
        return to_verdict(self.incident_id, a.cluster, a.clues, a.result, a.decision, now)


def _outage_state(share: float | None) -> str:
    if share is None:
        return "not checked"
    return "listed" if share > 0 else "not listed"


def explain_change(old: Assessment, new: Assessment) -> str:
    """Plain-English reasons the new assessment differs from the old one."""
    reasons = []
    if new.clues.meter_count != old.clues.meter_count:
        reasons.append(f"silent meters {old.clues.meter_count} -> {new.clues.meter_count}")
    if new.clues.transformer_count != old.clues.transformer_count:
        reasons.append(
            f"transformers touched {old.clues.transformer_count} -> {new.clues.transformer_count}"
        )
    before, after = _outage_state(old.clues.outage_share), _outage_state(new.clues.outage_share)
    if before != after:
        reasons.append(f"Outage API {before} -> {after}")
    if new.clues.location_mismatch_share != old.clues.location_mismatch_share:
        reasons.append("Location Verification result changed")
    if new.result.rule != old.result.rule:
        reasons.append(f"rule '{old.result.rule}' -> '{new.result.rule}'")
    return "; ".join(reasons) or "clues shifted"


class IncidentTracker:
    def __init__(
        self,
        topology: Topology,
        scorer: Scorer = score_v1,
        costs: Costs = DEFAULT_COSTS,
        hold_s: float | None = None,
        linger: timedelta | None = None,
        split_bursts: bool = False,
    ) -> None:
        self._split_bursts = split_bursts
        self._hold_s = hold_s
        # None = close an incident as soon as its meters age out of the window (v1, v2).
        self._linger = linger
        self._topology = topology
        self._scorer = scorer
        self._costs = costs
        self._next_number = 1
        self.open: list[Incident] = []
        self.closed: list[Incident] = []

    def update(
        self,
        events: Iterable[MeterSilentEvent],
        now: datetime,
        signals: Signals | None = None,
    ) -> list[Incident]:
        """Re-score with everything known at `now`. Returns the incidents that are open."""
        assessments = assess(
            events,
            self._topology,
            now,
            signals=signals or Signals(),
            scorer=self._scorer,
            costs=self._costs,
            hold_s=self._hold_s,
            split_bursts=self._split_bursts,
        )

        still_open: list[Incident] = []
        unclaimed = list(self.open)
        in_clusters = {m.meter.meter_id for a in assessments for m in a.cluster.members}
        assessments, absorbed = self._absorb_pieces(assessments, unclaimed, now)
        for assessment in assessments:
            meter_ids = {m.meter.meter_id for m in assessment.cluster.members}
            # Same incident as before = the open incident it shares the most meters with.
            match = max(unclaimed, key=lambda i: len(i.meter_ids & meter_ids), default=None)
            if match is None or not (match.meter_ids & meter_ids):
                incident = Incident(f"inc-{self._next_number:04d}", now, assessment)
                self._next_number += 1
                self._record(incident, now, "incident opened")
            else:
                unclaimed.remove(match)
                incident = match
                old = incident.assessment
                if match.incident_id in absorbed or self._winding_down(old, meter_ids, now):
                    # Keep the whole cluster, but still listen to the APIs: a tamper's SIM
                    # can turn up somewhere else long after the meter went quiet.
                    assessment = assess_cluster(
                        old.cluster,
                        self._topology,
                        signals or Signals(),
                        self._scorer,
                        self._costs,
                        now=now,
                        hold_s=self._hold_s,
                    )
                incident.assessment = assessment
                if self._verdict_changed(old, assessment):
                    self._record(incident, now, explain_change(old, assessment))
            still_open.append(incident)

        # Whatever was open and no longer shows up has aged out of the 15-minute window
        # (or its meters came back).
        for incident in unclaimed:
            if incident.meter_ids <= in_clusters:
                # All its meters are now part of other incidents (a few early drops that a bigger
                # outage has since taken in). Keeping it open would count them twice, and a lone
                # meter left lingering ends up with a technician sent to it.
                incident.closed_at = now
                incident.close_reason = MERGED_REASON
                self.closed.append(incident)
                continue
            if self._still_dark(incident, now, signals):
                # Its meters are still silent, they just went quiet over 15 minutes ago. Keep it
                # open and keep listening: a tampered SIM can turn up elsewhere 5-30 minutes
                # after the meter was unplugged.
                old = incident.assessment
                incident.assessment = assess_cluster(
                    old.cluster,
                    self._topology,
                    signals or Signals(),
                    self._scorer,
                    self._costs,
                    now=now,
                    hold_s=self._hold_s,
                )
                if self._verdict_changed(old, incident.assessment):
                    self._record(incident, now, explain_change(old, incident.assessment))
                still_open.append(incident)
                continue
            incident.closed_at = now
            incident.close_reason = self._close_reason(incident, now, signals)
            self.closed.append(incident)
        self.open = still_open
        return still_open

    def _close_reason(self, incident: Incident, now: datetime, signals: Signals | None) -> str:
        restored = (signals.restored if signals else None) or {}
        if any(
            (back := restored.get(m.meter.msisdn)) is not None and back >= m.silent_at
            for m in incident.assessment.cluster.members
        ):
            return "meters back online"
        if self._linger is None:
            return "no meter went quiet in the last 15 minutes"
        minutes = round(self._linger.total_seconds() / 60)
        return f"still silent after {minutes} minutes; no longer tracked by the engine"

    def _still_dark(self, incident: Incident, now: datetime, signals: Signals | None) -> bool:
        """True when none of the incident's meters came back and it is younger than `linger`."""
        if self._linger is None or now - incident.opened_at > self._linger:
            return False
        restored = (signals.restored if signals else None) or {}
        return not any(
            (back := restored.get(m.meter.msisdn)) is not None and back >= m.silent_at
            for m in incident.assessment.cluster.members
        )

    @staticmethod
    def _absorb_pieces(
        assessments: list[Assessment], incidents: list[Incident], now: datetime
    ) -> tuple[list[Assessment], dict[str, set[str]]]:
        """Drop the extra pieces of an incident that is only ageing out.

        As a big outage ages out of the window, the last few meters left in it are often each
        the only silent one on their transformer, and the clustering no longer chains lone
        meters. Without this the incident would match one of those pieces and become a "meter
        fault", and the rest would open new incidents. If every cluster touching an incident is
        made only of its own meters and some of its meters aged out, nothing new was learned: the
        incident keeps its whole cluster (like `_winding_down`) and the extra pieces are dropped.
        A meter that came back online early doesn't stop this. Returns the assessments left, and
        for each such incident the meters of all its pieces.
        """
        aged_out = now - DEFAULT_WINDOW
        drop: set[int] = set()
        absorbed: dict[str, set[str]] = {}
        for incident in incidents:
            old_ids = incident.meter_ids
            pieces = [
                i
                for i, a in enumerate(assessments)
                if {m.meter.meter_id for m in a.cluster.members} & old_ids
            ]
            if len(pieces) < 2:
                continue
            seen = {m.meter.meter_id for i in pieces for m in assessments[i].cluster.members}
            gone = [m for m in incident.assessment.cluster.members if m.meter.meter_id not in seen]
            if seen <= old_ids and any(m.silent_at < aged_out for m in gone):
                drop.update(pieces[1:])
                absorbed[incident.incident_id] = seen
        return [a for i, a in enumerate(assessments) if i not in drop], absorbed

    @staticmethod
    def _winding_down(old: Assessment, meter_ids: set[str], now: datetime) -> bool:
        """True when the cluster only shrank because its first meters aged out of the window.

        Without this, a power cut slowly turns into a "meter fault": the last-gasp meters drop
        out of the 15-minute window first, and the last few timed-out meters left behind look
        like one broken meter. Nothing new was learned about the meters, so the incident keeps
        all of them until it closes. Meters that came back (a restore) are recent, so they don't
        count here.
        """
        gone = [m for m in old.cluster.members if m.meter.meter_id not in meter_ids]
        old_ids = {m.meter.meter_id for m in old.cluster.members}
        aged_out = now - DEFAULT_WINDOW
        return bool(gone) and meter_ids <= old_ids and all(m.silent_at < aged_out for m in gone)

    @staticmethod
    def _verdict_changed(old: Assessment, new: Assessment) -> bool:
        return (
            new.result.cause is not old.result.cause
            or new.decision.action is not old.decision.action
            or abs(new.result.confidence - old.result.confidence) >= 0.01
        )

    @staticmethod
    def _record(incident: Incident, now: datetime, why: str) -> None:
        a = incident.assessment
        incident.history.append(
            Change(now, a.result.cause, a.result.confidence, a.decision.action, why)
        )
