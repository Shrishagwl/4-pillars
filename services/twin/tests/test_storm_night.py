"""The storm-night scenario (story 1): several faults of different kinds within ten minutes."""

from collections import Counter
from pathlib import Path

from twin.run import run_scenario
from twin.scenario import load_scenario

SCENARIO = Path(__file__).parents[1] / "scenarios" / "storm-night.yaml"


def test_storm_night_has_three_power_cuts_a_network_outage_and_two_meter_faults():
    result = run_scenario(load_scenario(SCENARIO), seed=1)
    causes = Counter(fault.cause.value for fault in result.answer_key)
    assert causes == {"POWER": 3, "NETWORK": 1, "METER_FAULT": 2}
    starts = sorted(fault.started_at for fault in result.answer_key)
    assert (starts[-1] - starts[0]).total_seconds() <= 10 * 60  # all within ten minutes
    [network] = [f for f in result.answer_key if f.cause.value == "NETWORK"]
    assert network.target == "Brunswick"
