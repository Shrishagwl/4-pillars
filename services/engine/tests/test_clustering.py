from datetime import UTC, datetime, timedelta

import pytest

from engine.clustering import cluster_silent_meters
from engine.contracts import MeterSilentEvent, reason_group
from engine.topology import Meter, Topology

NOW = datetime(2026, 11, 12, 10, 0, tzinfo=UTC)

# Three transformers of four meters each. T1 and T2 are in Carlton, T3 is in Brunswick.
LAYOUT = {"T1": "Carlton", "T2": "Carlton", "T3": "Brunswick"}
METERS = [
    Meter(f"{t}-M{n}", f"61400{ti}{n:02d}", t, suburb)
    for ti, (t, suburb) in enumerate(LAYOUT.items(), start=1)
    for n in range(1, 5)
]
TOPOLOGY = Topology(METERS)
MSISDN = {m.meter_id: m.msisdn for m in METERS}


def silent(meter_id: str, minutes_ago: float, code: int = 7) -> MeterSilentEvent:
    when = NOW - timedelta(minutes=minutes_ago)
    return MeterSilentEvent(
        eventId=f"e-{meter_id}-{minutes_ago}",
        subscriptionId="sub-1",
        msisdn=MSISDN.get(meter_id, meter_id),
        reasonCode=code,
        reasonGroup=reason_group(code),
        eventTime=when,
        receivedAt=when,
    )


def ids(cluster) -> list[str]:
    return sorted(m.meter.meter_id for m in cluster.members)


def test_no_events_gives_no_clusters():
    assert cluster_silent_meters([], TOPOLOGY, NOW) == []


def test_single_meter_is_its_own_cluster():
    [cluster] = cluster_silent_meters([silent("T1-M1", 3)], TOPOLOGY, NOW)
    assert ids(cluster) == ["T1-M1"]
    assert cluster.size == 1
    assert cluster.transformer_ids == {"T1"}
    assert cluster.suburbs == {"Carlton"}


def test_meters_on_one_transformer_cluster_even_when_minutes_apart():
    # Last-gasp meters report at once, the rest only after the detection delay.
    events = [silent("T1-M1", 9, code=6), silent("T1-M2", 9, code=6), silent("T1-M3", 2)]
    [cluster] = cluster_silent_meters(events, TOPOLOGY, NOW)
    assert ids(cluster) == ["T1-M1", "T1-M2", "T1-M3"]
    assert cluster.first_silent_at == NOW - timedelta(minutes=9)
    assert cluster.last_silent_at == NOW - timedelta(minutes=2)


def test_suburb_wide_drop_joins_transformers_into_one_cluster():
    # T1 and T2 share Carlton and drop within a minute of each other.
    events = [silent("T1-M1", 5), silent("T1-M2", 4.5), silent("T2-M1", 4), silent("T2-M3", 3.5)]
    [cluster] = cluster_silent_meters(events, TOPOLOGY, NOW)
    assert cluster.transformer_ids == {"T1", "T2"}
    assert cluster.size == 4


def test_same_suburb_but_far_apart_in_time_stays_separate():
    events = [silent("T1-M1", 12), silent("T2-M1", 2)]
    clusters = cluster_silent_meters(events, TOPOLOGY, NOW)
    assert [ids(c) for c in clusters] == [["T1-M1"], ["T2-M1"]]


def test_different_suburbs_never_join():
    events = [silent("T1-M1", 3), silent("T3-M1", 3)]
    clusters = cluster_silent_meters(events, TOPOLOGY, NOW)
    assert sorted(ids(c) for c in clusters) == [["T1-M1"], ["T3-M1"]]


def test_events_outside_the_window_are_ignored():
    events = [silent("T1-M1", 16), silent("T1-M2", 15), silent("T1-M3", -60)]
    [cluster] = cluster_silent_meters(events, TOPOLOGY, NOW)
    assert ids(cluster) == ["T1-M2"]  # 16 min is too old, an hour ahead is bad data


def test_repeat_events_for_one_meter_keep_the_earliest():
    events = [silent("T1-M1", 2, code=7), silent("T1-M1", 8, code=6)]
    [cluster] = cluster_silent_meters(events, TOPOLOGY, NOW)
    assert cluster.size == 1
    assert cluster.members[0].reason_code == 6
    assert cluster.first_silent_at == NOW - timedelta(minutes=8)


def test_unknown_msisdn_is_skipped():
    events = [silent("61499999999", 3), silent("T1-M1", 3)]
    [cluster] = cluster_silent_meters(events, TOPOLOGY, NOW)
    assert ids(cluster) == ["T1-M1"]


def test_result_does_not_depend_on_event_order():
    events = [silent("T1-M1", 5), silent("T2-M1", 4), silent("T3-M2", 4), silent("T1-M4", 1)]
    forward = cluster_silent_meters(events, TOPOLOGY, NOW)
    backward = cluster_silent_meters(list(reversed(events)), TOPOLOGY, NOW)
    assert forward == backward
    assert [c.cluster_id for c in forward] == ["c-T1-M1", "c-T3-M2"]


def test_duplicate_msisdn_in_topology_is_rejected():
    with pytest.raises(ValueError, match="duplicate msisdn"):
        Topology([METERS[0], METERS[0]])


def test_a_power_cut_is_split_from_a_meter_dying_next_door():
    from test_pipeline import NOW, TOPOLOGY, power_outage_on, silent

    # T5 loses power; at the same moment one meter on T6 (same suburb) dies with no last gasp.
    events = [*power_outage_on("T5"), silent("T6-M01", 395, 7)]
    glued = cluster_silent_meters(events, TOPOLOGY, NOW)
    split = cluster_silent_meters(events, TOPOLOGY, NOW, split_bursts=True)
    assert len(glued) == 1  # the suburb rule links them (v1, v2)
    assert sorted(c.size for c in split) == [1, 20]
    assert next(c for c in split if c.size == 1).members[0].meter.meter_id == "T6-M01"


def test_a_network_outage_is_not_split():
    from test_pipeline import NOW, TOPOLOGY, network_outage_in_carlton

    events = network_outage_in_carlton()  # timeouts only: no burst of last gasps
    assert len(cluster_silent_meters(events, TOPOLOGY, NOW, split_bursts=True)) == 1


def test_an_event_a_few_minutes_in_the_future_counts_as_now():
    # Telstra's clock 5 minutes ahead of ours: the meter must show up now, not 5 minutes late.
    [cluster] = cluster_silent_meters([silent("T1-M1", -5)], TOPOLOGY, NOW)
    assert ids(cluster) == ["T1-M1"]
    assert cluster.members[0].silent_at == NOW
    # Hours ahead is bad data, not skew: still ignored.
    assert cluster_silent_meters([silent("T1-M1", -120)], TOPOLOGY, NOW) == []


def test_a_power_cut_stamped_slightly_in_the_future_is_still_a_burst():
    from engine.clustering import power_burst_transformers

    cut = [silent(f"T1-M{n}", -3, code=0) for n in range(1, 5)]  # all detached, 3 min ahead
    assert power_burst_transformers(cut, TOPOLOGY, NOW) == {"T1"}


def test_lone_dropouts_in_one_suburb_do_not_chain_together():
    from test_pipeline import NOW, TOPOLOGY, silent

    # Storm night: two meters fail on their own in Carlton, on different transformers, with two
    # noise blips between them. Each drop is under 2 minutes from the next, so the suburb rule
    # used to chain all four into one cluster that read as a network outage.
    events = [
        silent("T1-M03", 300, 7),  # meter fault
        silent("T2-M10", 230, 7),  # noise
        silent("T3-M07", 160, 7),  # meter fault
        silent("T4-M05", 90, 7),  # noise
    ]
    clusters = cluster_silent_meters(events, TOPOLOGY, NOW, split_bursts=True)
    assert sorted(ids(c) for c in clusters) == [["T1-M03"], ["T2-M10"], ["T3-M07"], ["T4-M05"]]


def test_a_network_outage_still_takes_in_a_lone_meter_near_it():
    from test_pipeline import NOW, TOPOLOGY, network_outage_in_carlton, silent

    # The outage hits T1-T3 hard, and only one meter on T4 drops, 95 s after the last of them.
    # That lone meter is close in time to a real outage in its suburb, so it joins it as before.
    hit = [e for e in network_outage_in_carlton() if TOPOLOGY.get(e.msisdn).transformer_id != "T4"]
    events = [*hit, silent("T4-M01", 200, 7)]
    [cluster] = cluster_silent_meters(events, TOPOLOGY, NOW, split_bursts=True)
    assert cluster.transformer_ids == {"T1", "T2", "T3", "T4"}
    assert cluster.size == 43


def test_a_meter_fault_and_two_blips_on_a_big_transformer_stay_separate():
    # The live storm-night run: on T-10 (140 meters) M-0846 died and two other meters blipped;
    # on T-01 (93 meters, same suburb) M-0079 died a minute later. Three silent meters out of
    # 140 is noise, not a transformer event, so none of the four may join up.
    big = [Meter(f"T10-{n:03d}", f"6141{n:04d}", "T10", "Coburg") for n in range(140)]
    small = [Meter(f"T01-{n:03d}", f"6142{n:04d}", "T01", "Coburg") for n in range(93)]
    topology = Topology(big + small)

    def drop(meter: Meter, minutes_ago: float) -> MeterSilentEvent:
        when = NOW - timedelta(minutes=minutes_ago)
        return MeterSilentEvent(
            eventId=f"e-{meter.meter_id}",
            subscriptionId="sub-1",
            msisdn=meter.msisdn,
            reasonCode=7,
            reasonGroup=reason_group(7),
            eventTime=when,
            receivedAt=when,
        )

    events = [drop(big[0], 8), drop(big[44], 7.5), drop(small[5], 6.5), drop(big[69], 5)]
    clusters = cluster_silent_meters(events, topology, NOW, split_bursts=True)
    assert [c.size for c in clusters] == [1, 1, 1, 1]

    # The same transformer with 20 of its meters silent is busy, and they are one cluster.
    cut = [drop(big[n], 4 + n * 0.01) for n in range(20)]
    [cluster] = cluster_silent_meters(cut, topology, NOW)
    assert cluster.size == 20
