"""Stress cases for engine v3: several faults at once, big outages, noise, messy event streams.

Each case is a twin scenario played through the engine; every fault in the answer key must
end up in an incident with the right cause. Layout 42 only (never a held-out layout).
"""

import random
from dataclasses import replace
from functools import cache

import pytest
from engine.contracts import Cause
from twin.grid import build_twin, distance_m
from twin.run import run_scenario
from twin.scenario import parse_scenario

from evaluation.final import cause_of, replay
from evaluation.sim import SimSettings
from evaluation.training import train_v3, v3_system

TWIN = build_twin(42)


@cache
def v3():
    return v3_system(train_v3(SimSettings()))


def play(faults, seed=1, noise=None, minutes=60):
    data = {"name": "stress", "twin_seed": 42, "duration_min": minutes, "faults": faults}
    if noise:
        data["noise"] = {"dropouts_per_hour": noise}
    result = run_scenario(parse_scenario(data), seed)
    return result, replay(result, v3())


def assert_all_right(result, incidents):
    # The twin and the engine each have their own Cause enum, so compare the names.
    for fault in result.answer_key:
        assert cause_of(incidents, fault.meter_ids) == Cause(fault.cause.value), fault.target


def neighbours(transformer_id: str) -> list[str]:
    t = next(t for t in TWIN.transformers if t.id == transformer_id)
    others = sorted(
        (x for x in TWIN.transformers if x.id != t.id),
        key=lambda x: distance_m(t.lat, t.lon, x.lat, x.lon),
    )
    return [x.id for x in others]


def test_two_faults_at_once_next_to_each_other():
    near = neighbours("T-05")[0]
    meter = TWIN.meters_on(near)[0].meter_id
    result, incidents = play(
        [
            {"kind": "power", "at_min": 10, "transformer": "T-05"},
            {"kind": "meter", "at_min": 10, "meter": meter},
        ]
    )
    assert_all_right(result, incidents)


def test_power_cut_during_a_network_outage_in_the_same_suburb():
    suburb = "Coburg"
    transformer = next(t.id for t in TWIN.transformers if TWIN.meters_on(t.id)[0].suburb == suburb)
    result, incidents = play(
        [
            {"kind": "network", "at_min": 5, "suburb": suburb, "notice_lag_min": [5, 10]},
            {"kind": "power", "at_min": 20, "transformer": transformer},
        ]
    )
    power = next(f for f in result.answer_key if f.cause.value == "POWER")
    assert cause_of(incidents, power.meter_ids) is Cause.POWER
    network = next(f for f in result.answer_key if f.cause.value == "NETWORK")
    others = set(network.meter_ids) - set(power.meter_ids)
    assert cause_of(incidents, others) is Cause.NETWORK


def test_a_very_large_outage_across_five_transformers():
    five = ["T-05", *neighbours("T-05")[:4]]
    result, incidents = play([{"kind": "power", "at_min": 10, "transformer": t} for t in five])
    assert_all_right(result, incidents)


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_a_single_tampered_meter_on_a_noisy_day(seed):
    meter = TWIN.meters[100].meter_id
    result, incidents = play(
        [{"kind": "tamper", "at_min": 10, "meter": meter, "reappear_after_min": [5, 15]}],
        seed=seed,
        noise=30,
    )
    assert_all_right(result, incidents)


def test_duplicated_and_shuffled_events_give_the_same_verdicts():
    faults = [{"kind": "power", "at_min": 10, "transformer": "T-05"}]
    result, incidents = play(faults)
    messy_reports = list(result.loc_reports) * 2  # every report twice
    random.Random(0).shuffle(messy_reports)
    messy = replay(replace(result, loc_reports=tuple(messy_reports)), v3())
    for fault in result.answer_key:
        assert cause_of(messy, fault.meter_ids) is cause_of(incidents, fault.meter_ids)
