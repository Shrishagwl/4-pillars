"""Step 1 of the engine: group silent meters into clusters (one cluster = one suspected incident).

Two silent meters end up in the same cluster when either is true:
  1. they share a transformer, or
  2. they are in the same suburb and went silent within `suburb_link_gap` of each other.

Links chain: if A links to B and B links to C, all three are one cluster. That is how a
suburb-wide network outage, where meters drop one after another, becomes a single cluster.

Rule 2 has a time limit and rule 1 does not, on purpose. A transformer is small, so two silent
meters on it in the same 15 minutes are almost certainly one event. A suburb is big, so two
unrelated meter faults can easily happen in it on the same day; they only count as one event
if they drop close together.

With `split_bursts` (engine v3) there is one more step after the rules: a cluster with no busy
transformer is split back into single meters. A transformer is busy when at least 2 of its
meters and at least `BUSY_SHARE` (10%) of all its meters are silent. A power cut or a network
outage takes out most of a transformer's meters within a minute or two, so a real outage always
has busy transformers and is left alone. A meter fault or a short dropout takes out one meter.
Why: on a noisy evening (the storm-night scenario) a dead meter and two short dropouts on one
140-meter transformer (2% of it) were glued together by rule 1, a dead meter on the next
transformer joined them by rule 2, and the four meters across two transformers read as one
incident, sometimes as a network outage. None of those transformers is busy, so now each meter
is its own incident. Because the step only looks at finished clusters, the rules that build a
real outage's cluster are unchanged.
"""

import logging
from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta

from .contracts import MeterSilentEvent, ReasonGroup, reason_group
from .topology import Meter, Topology

log = logging.getLogger(__name__)

DEFAULT_WINDOW = timedelta(minutes=15)
# Telstra stamps events with its own clock. If that clock is a little ahead of ours, an event can
# look like it's from the future; without this it was ignored until our clock caught up, so the
# meter showed up late. Up to this much ahead counts as "now"; further ahead is treated as bad data.
MAX_CLOCK_SKEW = timedelta(minutes=10)
DEFAULT_SUBURB_LINK_GAP = timedelta(minutes=2)
# A transformer with at least this share of its meters silent (and at least 2) is "busy": something
# is wrong on it as a whole. Noise is a few percent at most; power cuts and outages are 60-100%.
BUSY_SHARE = 0.1


@dataclass(frozen=True, slots=True)
class SilentMeter:
    meter: Meter
    reason_code: int
    silent_at: datetime


@dataclass(frozen=True, slots=True)
class Cluster:
    cluster_id: str
    members: tuple[SilentMeter, ...]  # sorted by silent_at, then meter_id

    @property
    def size(self) -> int:
        return len(self.members)

    @property
    def transformer_ids(self) -> frozenset[str]:
        return frozenset(m.meter.transformer_id for m in self.members)

    @property
    def suburbs(self) -> frozenset[str]:
        return frozenset(m.meter.suburb for m in self.members)

    @property
    def first_silent_at(self) -> datetime:
        return self.members[0].silent_at

    @property
    def last_silent_at(self) -> datetime:
        return self.members[-1].silent_at


class _UnionFind:
    """Keeps track of which items are in the same group. union(a, b) merges two groups."""

    def __init__(self, size: int) -> None:
        self._parent = list(range(size))

    def find(self, i: int) -> int:
        while self._parent[i] != i:
            self._parent[i] = self._parent[self._parent[i]]  # shorten the path as we go
            i = self._parent[i]
        return i

    def union(self, a: int, b: int) -> None:
        root_a, root_b = self.find(a), self.find(b)
        if root_a != root_b:
            self._parent[root_b] = root_a


def _sort_key(member: SilentMeter) -> tuple[datetime, str]:
    return (member.silent_at, member.meter.meter_id)


def silent_meters_in_window(
    events: Iterable[MeterSilentEvent],
    topology: Topology,
    now: datetime,
    window: timedelta = DEFAULT_WINDOW,
    restored: Mapping[str, datetime] | None = None,
) -> list[SilentMeter]:
    """Meters that went silent between `now - window` and `now`, one entry per meter.

    If a meter has several events in the window we keep the earliest (when it first dropped).
    Events for SIMs that are not in the topology are skipped.

    `restored` maps msisdn -> when that SIM came back online. A meter that came back after it
    dropped is not silent any more. Telstra's API has no such event today, so this is None
    unless we are testing the "restore event" API proposal.
    """
    earliest: dict[str, SilentMeter] = {}
    unknown = skewed = 0
    for event in events:
        when = event.eventTime
        if when > now:
            if when - now > MAX_CLOCK_SKEW:
                continue
            when, skewed = now, skewed + 1
        if when < now - window:
            continue
        meter = topology.get(event.msisdn)
        if meter is None:
            unknown += 1
            continue
        if restored is not None:
            back_at = restored.get(event.msisdn)
            if back_at is not None and when <= back_at <= now:
                continue
        seen = earliest.get(meter.meter_id)
        if seen is None or when < seen.silent_at:
            earliest[meter.meter_id] = SilentMeter(meter, event.reasonCode, when)
    if unknown:
        log.warning("skipped events for unknown msisdns", extra={"count": unknown})
    if skewed:
        log.warning(
            "events timed in the future, counted as now (clock skew)", extra={"count": skewed}
        )
    return sorted(earliest.values(), key=_sort_key)


def cluster_silent_meters(
    events: Iterable[MeterSilentEvent],
    topology: Topology,
    now: datetime,
    window: timedelta = DEFAULT_WINDOW,
    suburb_link_gap: timedelta = DEFAULT_SUBURB_LINK_GAP,
    restored: Mapping[str, datetime] | None = None,
    split_bursts: bool = False,
) -> list[Cluster]:
    """Group the meters that went silent in the window. Returns clusters, earliest first."""
    events = events if isinstance(events, list | tuple) else list(events)  # read twice below
    silent = silent_meters_in_window(events, topology, now, window, restored)
    clusters = _link(silent, suburb_link_gap)
    if split_bursts:
        powered_off = power_burst_transformers(events, topology, now)
        clusters = [
            part for c in clusters for part in _split_power_bursts(c, powered_off, suburb_link_gap)
        ]
        clusters = [part for c in clusters for part in _split_scattered(c, topology)]
    return sorted(clusters, key=lambda c: (c.first_silent_at, c.cluster_id))


def _link(silent: list[SilentMeter], suburb_link_gap: timedelta) -> list[Cluster]:
    """Union the meters by transformer and by suburb-and-time (rules 1 and 2)."""
    groups = _UnionFind(len(silent))

    by_transformer: dict[str, list[int]] = defaultdict(list)
    by_suburb: dict[str, list[int]] = defaultdict(list)
    for i, member in enumerate(silent):
        by_transformer[member.meter.transformer_id].append(i)
        by_suburb[member.meter.suburb].append(i)

    # Rule 1: same transformer. Linking each meter to the first one joins them all.
    for indexes in by_transformer.values():
        for i in indexes[1:]:
            groups.union(indexes[0], i)

    # Rule 2: same suburb and close in time. `silent` is in time order, so comparing each
    # meter with the one just before it finds every chain.
    for indexes in by_suburb.values():
        for prev, cur in zip(indexes, indexes[1:], strict=False):
            if silent[cur].silent_at - silent[prev].silent_at <= suburb_link_gap:
                groups.union(prev, cur)

    members_by_root: dict[int, list[SilentMeter]] = defaultdict(list)
    for i, member in enumerate(silent):
        members_by_root[groups.find(i)].append(member)

    clusters = [
        Cluster(
            # Named after its lowest meter id, so the same incident keeps the same id
            # when the engine re-runs a moment later with a few more events.
            cluster_id="c-" + min(m.meter.meter_id for m in members),
            members=tuple(members),
        )
        for members in members_by_root.values()
    ]
    return clusters


# A transformer whose meters say "detached" (most send a last gasp) within this long of each
# other, covering at least this share of its meters that were still online, has lost power.
BURST_WINDOW = timedelta(seconds=30)
BURST_SHARE = 0.5
BURST_MIN_METERS = 3
# How far back we look for that burst. Longer than the clustering window: the last gasps age
# out of the 15 minutes long before the transformer's meters come back.
BURST_LOOKBACK = timedelta(hours=1)


def power_burst_transformers(
    events: Iterable[MeterSilentEvent], topology: Topology, now: datetime
) -> set[str]:
    """Transformers whose meters said "detached" together in the last hour (a power cut)."""
    first_seen: dict[str, tuple[datetime, int, str]] = {}
    for event in events:
        # Only the gaps between drops matter here, so a small skew is kept as it is.
        if not (now - BURST_LOOKBACK <= event.eventTime <= now + MAX_CLOCK_SKEW):
            continue
        meter = topology.get(event.msisdn)
        if meter is None:
            continue
        seen = first_seen.get(meter.meter_id)
        if seen is None or event.eventTime < seen[0]:
            first_seen[meter.meter_id] = (event.eventTime, event.reasonCode, meter.transformer_id)

    by_transformer: dict[str, list[tuple[datetime, int]]] = defaultdict(list)
    for at, code, transformer in first_seen.values():
        by_transformer[transformer].append((at, code))

    powered_off = set()
    for transformer, drops in by_transformer.items():
        drops.sort()
        detached = [at for at, code in drops if reason_group(code) is ReasonGroup.DETACHED]
        start = 0
        for end, t in enumerate(detached):
            while t - detached[start] > BURST_WINDOW:
                start += 1
            count = end - start + 1
            # Meters already silent before the burst (say, in a network outage) can't send a
            # last gasp, so the share is of the meters that were still online.
            already = sum(1 for at, _ in drops if at < detached[start])
            online = topology.meters_on_transformer(transformer) - already
            if count >= BURST_MIN_METERS and count >= BURST_SHARE * max(online, 1):
                powered_off.add(transformer)
                break
    return powered_off


def _split_power_bursts(
    cluster: Cluster, powered_off: set[str], suburb_link_gap: timedelta
) -> list[Cluster]:
    """Pull each power-cut transformer out of a bigger cluster (engine v3).

    The suburb rule links meters that went quiet close together, which is right for a network
    outage but also glues a power cut to whatever else is going on nearby: a meter dying next
    door, or a network outage in the same suburb. A power cut has its own fingerprint (one
    transformer's meters saying "detached" within seconds), so each such transformer becomes its
    own cluster and the rest is grouped again without it.
    """
    transformers = cluster.transformer_ids
    cut = transformers & powered_off
    if len(transformers) < 2 or not cut or cut == transformers:
        return [cluster]
    parts = []
    for t in sorted(cut):
        members = sorted((m for m in cluster.members if m.meter.transformer_id == t), key=_sort_key)
        parts.append(Cluster("c-" + min(m.meter.meter_id for m in members), tuple(members)))
    rest = [m for m in cluster.members if m.meter.transformer_id not in cut]
    return parts + _link(sorted(rest, key=_sort_key), suburb_link_gap)


def _split_scattered(cluster: Cluster, topology: Topology) -> list[Cluster]:
    """Split a cluster with no busy transformer into single meters (engine v3, see the top)."""
    if cluster.size < 2:
        return [cluster]
    per_transformer: dict[str, int] = defaultdict(int)
    for m in cluster.members:
        per_transformer[m.meter.transformer_id] += 1
    for transformer, count in per_transformer.items():
        if count >= 2 and count >= BUSY_SHARE * topology.meters_on_transformer(transformer):
            return [cluster]
    return [Cluster("c-" + m.meter.meter_id, (m,)) for m in cluster.members]
