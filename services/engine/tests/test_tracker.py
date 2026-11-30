from datetime import timedelta

from test_pipeline import NOW, TOPOLOGY, network_outage_in_carlton, power_outage_on, silent

from engine.contracts import Action, Cause
from engine.pipeline import Signals
from engine.tracker import IncidentTracker


def until(events, when):
    return [e for e in events if e.eventTime <= when]


def test_network_confidence_rises_when_the_outage_is_listed():
    events = network_outage_in_carlton()
    tracker = IncidentTracker(TOPOLOGY)

    # Two minutes in: a few meters, nothing listed.
    early = NOW - timedelta(seconds=380)
    [incident] = tracker.update(until(events, early), early, Signals(outage_suburbs=set()))
    first_id = incident.incident_id
    assert incident.assessment.decision.action is Action.MANUAL_REVIEW

    # All meters have dropped, still nothing listed.
    middle = NOW - timedelta(seconds=120)
    [incident] = tracker.update(until(events, middle), middle, Signals(outage_suburbs=set()))
    assert incident.incident_id == first_id

    # Telstra lists the outage.
    [incident] = tracker.update(events, NOW, Signals(outage_suburbs={"Carlton"}))
    assert incident.incident_id == first_id
    assert incident.assessment.decision.action is Action.WAIT_FOR_NETWORK

    confidences = [change.confidence for change in incident.history]
    assert confidences == [0.55, 0.85]
    last = incident.history[-1]
    assert last.cause is Cause.NETWORK
    assert "Outage API not listed -> listed" in last.why
    assert "rule 'network-unlisted' -> 'network-listed'" in last.why
    assert incident.history[0].why == "incident opened"


def test_no_history_line_when_nothing_about_the_verdict_changes():
    events = power_outage_on("T5")
    tracker = IncidentTracker(TOPOLOGY)

    tracker.update(events, NOW - timedelta(seconds=30))
    [incident] = tracker.update(events, NOW)

    assert len(incident.history) == 1


def test_separate_incidents_get_separate_ids_and_keep_them():
    events = power_outage_on("T5") + [silent("T1-M03", 100, 7)]
    tracker = IncidentTracker(TOPOLOGY)

    first = {i.assessment.result.cause: i.incident_id for i in tracker.update(events, NOW)}
    later = NOW + timedelta(seconds=30)
    second = {i.assessment.result.cause: i.incident_id for i in tracker.update(events, later)}

    assert first == second
    assert sorted(first.values()) == ["inc-0001", "inc-0002"]


def test_incident_closes_when_it_ages_out_of_the_window():
    tracker = IncidentTracker(TOPOLOGY)
    tracker.update([silent("T1-M03", 100, 7)], NOW)

    much_later = NOW + timedelta(minutes=20)
    assert tracker.update([silent("T1-M03", 100, 7)], much_later) == []
    [closed] = tracker.closed
    assert closed.closed_at == much_later
    assert closed.assessment.result.cause is Cause.METER_FAULT  # last verdict is kept


def test_power_cut_keeps_its_verdict_while_it_ages_out():
    events = power_outage_on("T5")
    tracker = IncidentTracker(TOPOLOGY)
    [incident] = tracker.update(events, NOW)
    assert incident.assessment.result.cause is Cause.POWER

    # Nine minutes on, the last gasps have left the window but the timed-out meters have not.
    later = NOW + timedelta(minutes=9)
    [still] = tracker.update(events, later)
    assert still.incident_id == incident.incident_id
    assert still.assessment.result.cause is Cause.POWER
    assert len(still.meter_ids) == 20
    assert len(still.history) == 1


def test_incident_gives_a_verdict_for_the_dashboard():
    tracker = IncidentTracker(TOPOLOGY)
    [incident] = tracker.update(power_outage_on("T5"), NOW)

    verdict = incident.verdict(NOW)
    assert verdict.incidentId == "inc-0001"
    assert verdict.cause is Cause.POWER
    assert verdict.evidence


def test_a_dark_meter_lingers_and_picks_up_a_late_move():
    # One meter goes quiet. 20 minutes later it has aged out of the window, but Location
    # Verification now says its SIM is elsewhere: with linger the incident is still open and
    # turns into a tamper; without it, it closed as a meter fault and never saw the move.
    event = silent("T5-M01", 0, 7)
    late = NOW + timedelta(minutes=20)
    moved = Signals(moved_msisdns={event.msisdn})

    plain = IncidentTracker(TOPOLOGY)
    plain.update([event], NOW)
    assert plain.update([event], late, moved) == []

    lingering = IncidentTracker(TOPOLOGY, linger=timedelta(minutes=45))
    lingering.update([event], NOW)
    [incident] = lingering.update([event], late, moved)
    assert incident.assessment.result.cause is Cause.TAMPER
    # A meter that came back closes, and so does anything past the linger time.
    assert lingering.update([event], late, Signals(restored={event.msisdn: late})) == []
    assert lingering.closed[-1].close_reason == "meters back online"


def test_a_closed_incident_says_why():
    event = silent("T5-M01", 0, 7)
    tracker = IncidentTracker(TOPOLOGY, linger=timedelta(minutes=45))
    tracker.update([event], NOW)
    assert tracker.update([event], NOW + timedelta(minutes=50)) == []  # past the linger
    [closed] = tracker.closed
    assert closed.close_reason == "still silent after 45 minutes; no longer tracked by the engine"


def test_a_network_outage_ageing_out_does_not_fall_apart_into_meter_faults():
    # T1 and T2 drop hard, then one meter each on T3 and T4 a minute later. Once T1 and T2 age
    # out of the window, the two meters left are on transformers that aren't busy, so they are
    # split apart. The incident must stay one network outage, not turn into meter faults.
    hit = [f"T{t}-M{n:02d}" for t in (1, 2) for n in range(1, 15)]
    events = [silent(m, 500 - i * 5, 7) for i, m in enumerate(hit)]
    events += [silent("T3-M01", 300, 7), silent("T4-M01", 250, 7)]
    tracker = IncidentTracker(TOPOLOGY, split_bursts=True)
    [incident] = tracker.update(events, NOW)
    assert incident.assessment.result.cause is Cause.NETWORK
    assert len(incident.meter_ids) == 30

    later = NOW + timedelta(seconds=570)  # T1 and T2 have aged out, T3-M01 and T4-M01 have not
    [still] = tracker.update(events, later)
    assert still.incident_id == incident.incident_id
    assert still.assessment.result.cause is Cause.NETWORK
    assert len(still.meter_ids) == 30
