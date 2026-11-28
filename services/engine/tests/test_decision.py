import json

import pytest

from engine.contracts import Action, Cause
from engine.decision import (
    RIGHT_ACTION,
    Costs,
    choose_action,
    expected_cost,
    hold_lone_meters,
    load_costs,
)

# Fixed, round numbers so the arithmetic in these tests is easy to check by hand. The real
# defaults (docs/decision-costs.md) live in decision.py and can change without breaking these.
COSTS = Costs(
    truck_roll=300,
    power_crew=800,
    late_power_per_meter=10,
    meter_left_broken=100,
    missed_tamper=500,
    manual_review=8,
    review_delay_share=0.1,
)


def sure_of(cause: Cause, confidence: float) -> dict[Cause, float]:
    rest = (1 - confidence) / 3
    return {c: confidence if c is cause else rest for c in Cause}


def test_right_action_costs_nothing():
    for cause, action in RIGHT_ACTION.items():
        assert COSTS.cost(action, cause, meters=50) == 0


def test_wrong_actions_cost_the_visit_plus_what_was_missed():
    # Crew sent during a Telstra outage: the visit is wasted, nothing else is lost.
    assert COSTS.cost(Action.DISPATCH_POWER_CREW, Cause.NETWORK, 200) == 800
    # Waiting during a power cut: no visit, but 200 customers stay off.
    assert COSTS.cost(Action.WAIT_FOR_NETWORK, Cause.POWER, 200) == 2000
    # Technician sent to a power cut: both.
    assert COSTS.cost(Action.DISPATCH_METER_TECH, Cause.POWER, 200) == 2300


def test_wrong_person_at_the_meter_costs_half_a_second_visit():
    assert COSTS.cost(Action.DISPATCH_METER_TECH, Cause.TAMPER, 1) == 150
    assert COSTS.cost(Action.INVESTIGATE_TAMPER, Cause.METER_FAULT, 1) == 150


def test_review_costs_the_operator_plus_a_share_of_the_delay():
    assert COSTS.cost(Action.MANUAL_REVIEW, Cause.NETWORK, 200) == 8
    assert COSTS.cost(Action.MANUAL_REVIEW, Cause.POWER, 200) == 8 + 0.1 * 2000


def test_expected_cost_is_the_weighted_average():
    probabilities = {Cause.POWER: 0.5, Cause.NETWORK: 0.5, Cause.METER_FAULT: 0, Cause.TAMPER: 0}
    # Waiting: half the time it is a power cut for 100 customers (1000), half the time free.
    assert expected_cost(Action.WAIT_FOR_NETWORK, probabilities, 100, COSTS) == 500


@pytest.mark.parametrize("cause", list(Cause))
def test_confident_verdict_gets_its_matching_action(cause):
    decision = choose_action(sure_of(cause, 0.9), meters=40, costs=COSTS)
    assert decision.action is RIGHT_ACTION[cause]
    assert set(decision.expected_costs) == set(RIGHT_ACTION.values())


def test_below_sixty_percent_goes_to_manual_review():
    decision = choose_action(sure_of(Cause.NETWORK, 0.55), meters=40, costs=COSTS)
    assert decision.action is Action.MANUAL_REVIEW
    assert "55%" in decision.reason


def test_exactly_sixty_percent_is_enough_to_act():
    decision = choose_action(sure_of(Cause.POWER, 0.6), meters=40, costs=COSTS)
    assert decision.action is not Action.MANUAL_REVIEW


def test_big_cluster_can_justify_a_crew_even_when_power_is_not_the_top_cause():
    # 70% network, but 30% chance that 2,000 customers are without power.
    probabilities = {Cause.NETWORK: 0.7, Cause.POWER: 0.3, Cause.METER_FAULT: 0, Cause.TAMPER: 0}
    assert choose_action(probabilities, 2000, COSTS).action is Action.DISPATCH_POWER_CREW
    assert choose_action(probabilities, 20, COSTS).action is Action.WAIT_FOR_NETWORK


def test_costs_load_from_json(tmp_path):
    path = tmp_path / "costs.json"
    path.write_text(json.dumps({"truck_roll": 350}), encoding="utf-8")
    assert load_costs(path).truck_roll == 350
    assert load_costs(path).power_crew == Costs().power_crew  # not in the file: keeps the default

    path.write_text(json.dumps({"truck_rol": 350}), encoding="utf-8")
    with pytest.raises(ValueError, match="unknown cost names"):
        load_costs(path)


def test_real_costs_still_pick_the_matching_action_when_confident():
    # With the researched defaults, a 90% sure verdict on a 40-meter cluster still acts on it.
    for cause, action in RIGHT_ACTION.items():
        assert choose_action(sure_of(cause, 0.9), meters=40).action is action


def test_a_lone_new_meter_is_held_before_a_visit():
    tech = choose_action(sure_of(Cause.METER_FAULT, 0.9), 1)
    assert tech.action is Action.DISPATCH_METER_TECH
    held = hold_lone_meters(tech, size=1, age_s=120, moved=False, hold_s=900)
    assert held.action is Action.HOLD_AND_RECHECK
    assert "wait 13 more min" in held.reason
    # Not held: old enough, too big, the SIM moved, or no hold configured.
    assert hold_lone_meters(tech, 1, 900, False, 900).action is Action.DISPATCH_METER_TECH
    assert hold_lone_meters(tech, 4, 60, False, 900).action is Action.DISPATCH_METER_TECH
    assert hold_lone_meters(tech, 1, 60, True, 900).action is Action.DISPATCH_METER_TECH
    assert hold_lone_meters(tech, 1, 60, False, None).action is Action.DISPATCH_METER_TECH
    # Only visits are held: a power crew or waiting for the network goes ahead.
    crew = choose_action(sure_of(Cause.POWER, 0.9), 2)
    assert hold_lone_meters(crew, 2, 60, False, 900).action is crew.action


def test_a_hold_costs_only_the_delay_share():
    costs = Costs()
    assert costs.cost(Action.HOLD_AND_RECHECK, Cause.METER_FAULT, 1) == pytest.approx(
        costs.review_delay_share * costs.meter_left_broken
    )
    assert costs.cost(Action.HOLD_AND_RECHECK, Cause.NETWORK, 1) == 0
