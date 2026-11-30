import os
import uuid
from datetime import timedelta

import httpx2
import psycopg
import pytest
from test_gateway import FakeGateway
from test_pipeline import METERS, NOW, network_outage_in_carlton, power_outage_on, silent

from engine import db
from engine.contracts import Cause
from engine.gateway import Gateway
from engine.rules import RuleResult
from engine.service import EngineService
from engine.store import EngineStore
from engine.topology import Meter


def with_uuids(events):
    """The DB keys events by UUID; the pipeline helpers use readable ids."""
    return [
        e.model_copy(update={"eventId": str(uuid.uuid5(uuid.NAMESPACE_URL, e.eventId))})
        for e in events
    ]


class Clock:
    def __init__(self, now=NOW):
        self.now = now

    def __call__(self):
        return self.now


def service(store=None, gateway=None, clock=None, meters=METERS) -> EngineService:
    return EngineService(lambda: list(meters), store=store, gateway=gateway, clock=clock or Clock())


def test_events_in_give_an_incident_with_a_verdict():
    s = service()
    s.rebuild()
    s.accept(power_outage_on("T5"))
    [incident] = s.incidents
    assert incident.assessment.result.cause is Cause.POWER
    assert incident.incident_id == "inc-0001"


def test_repeats_are_ignored_even_under_a_new_event_id():
    s = service()
    s.rebuild()
    events = power_outage_on("T5")
    s.accept(events)
    s.accept([e.model_copy(update={"eventId": "another-id"}) for e in events])
    assert len(s._events) == len(events)
    assert len(s.incidents) == 1


def test_out_of_order_events_give_the_same_verdict():
    events = power_outage_on("T5")
    ordered, shuffled = service(), service()
    ordered.rebuild()
    shuffled.rebuild()
    ordered.accept(events)
    for e in reversed(events):  # one at a time, newest first
        shuffled.accept([e])
    a, b = ordered.incidents[0].assessment, shuffled.incidents[0].assessment
    assert (a.result.cause, a.cluster.size) == (b.result.cause, b.cluster.size)


def test_an_unknown_sim_reloads_the_meter_list():
    loads = []
    extra = Meter("X-M01", "61499990001", "TX", "Carlton")

    def load():
        loads.append(1)
        return [*METERS, extra] if len(loads) > 1 else list(METERS)

    s = EngineService(load, clock=Clock(), topology_refresh=timedelta(0))
    s.rebuild()
    event = power_outage_on("T5")[0].model_copy(update={"msisdn": extra.msisdn, "eventId": "x"})
    s.accept([event])
    assert len(loads) == 2 and s._topology.get(extra.msisdn) is not None


def test_gateway_signals_feed_the_verdict():
    # Carlton meters with a postcode, so the engine can ask Network Availability about them.
    meters = [
        Meter(
            m.meter_id,
            m.msisdn,
            m.transformer_id,
            m.suburb,
            "3053" if m.suburb == "Carlton" else "3056",
        )
        for m in METERS
    ]
    fake = FakeGateway(outages={"Carlton": [{"suburb": "CARLTON", "start": "x", "end": None}]})
    gw = Gateway("http://gateway:8082", transport=httpx2.MockTransport(fake), auth=lambda _: {})
    s = service(gateway=gw, meters=meters)
    s.rebuild()
    s.accept(network_outage_in_carlton())
    assert s.incidents[0].assessment.result.cause is Cause.NETWORK
    assert any(r.url.path == "/v1/network-availability" for r in fake.requests)


def test_an_incident_past_the_window_still_gets_telstra_answers():
    # A lone meter times out; its SIM can't be located at first. 20 minutes later (outside the
    # 15-minute clustering window, still inside the 45-minute linger) the SIM turns up somewhere
    # else. The engine has to keep asking the gateway, or it never sees the move.
    lone = Meter("T5-M01", "61450001", "T5", "Brunswick", "3056", "VIC", -37.77, 144.96)
    meters = [lone, *(m for m in METERS if m.meter_id != "T5-M01")]
    fake = FakeGateway(located={lone.msisdn: None})
    gw = Gateway("http://gateway:8082", transport=httpx2.MockTransport(fake), auth=lambda _: {})
    clock = Clock(NOW)
    s = service(gateway=gw, clock=clock, meters=meters)
    s.rebuild()
    event = silent("T5-M01", 0, 7).model_copy(update={"msisdn": lone.msisdn})
    s.accept([event])
    [incident] = s.incidents
    assert incident.assessment.result.cause is Cause.METER_FAULT

    fake.located[lone.msisdn] = "FALSE"  # now seen somewhere else
    clock.now = NOW + timedelta(minutes=20)
    asked_before = len(fake.requests)
    s.tick()
    [incident] = s.incidents
    assert len(fake.requests) > asked_before, "the gateway was not asked after the window"
    assert incident.assessment.result.cause is Cause.TAMPER
    assert incident.assessment.clues.outage_share is not None  # Network Availability was asked


URL = os.environ.get("TEST_DATABASE_URL")


@pytest.fixture
def store():
    if not URL:
        pytest.skip("TEST_DATABASE_URL not set")
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute("DROP SCHEMA IF EXISTS engine CASCADE")
        db.migrate(conn)
    conn = psycopg.connect(URL)
    yield EngineStore(conn)
    conn.close()


def count(store, sql):
    return store._conn.execute(sql).fetchone()[0]


def test_writes_incidents_and_a_verdict_with_a_summary(store):
    s = service(store=store)
    s.rebuild()
    s.accept(with_uuids(power_outage_on("T5")))
    s.tick()  # nothing changed, so no second verdict row
    row = store._conn.execute(
        "SELECT incident_id, cause, action, summary FROM engine.verdicts"
    ).fetchall()
    assert len(row) == 1
    incident_id, cause, action, summary = row[0]
    assert (incident_id, cause, action) == ("inc-0001", "POWER", "DISPATCH_POWER_CREW")
    assert summary.startswith("20 meters went silent. The most likely cause is a power outage")
    assert count(store, "SELECT count(*) FROM engine.events") == 20
    latest = store.latest_verdicts()
    assert latest[0]["incidentId"] == "inc-0001" and latest[0]["meterIds"][0] == "T5-M01"


def test_first_verdict_time_stays_put_when_the_verdict_changes(store):
    clock = Clock()
    s = service(store=store, clock=clock)
    s.rebuild()
    events = with_uuids(power_outage_on("T5"))
    s.accept(events[:3])  # a few last gasps: first verdict
    clock.now = NOW + timedelta(minutes=2)
    s.accept(events[3:])  # the rest arrive: the verdict is updated
    assert count(store, "SELECT count(*) FROM engine.verdicts") >= 2
    [latest] = store.latest_verdicts()
    assert latest["firstVerdictAt"] == NOW.isoformat()
    assert latest["updatedAt"] != latest["firstVerdictAt"]


sure_of_meter_fault = {c: 0.9 if c is Cause.METER_FAULT else 0.1 / 3 for c in Cause}


def test_first_action_time_is_when_the_hold_ended_not_when_it_started(store):
    # A lone meter is held first (a verdict straight away, but "wait"); the first real
    # recommendation comes when the hold ends. That's the time the operator waited.
    clock = Clock()

    def fairly_sure_meter_fault(_clues):
        return RuleResult(Cause.METER_FAULT, 0.9, sure_of_meter_fault, "test", ())

    s = EngineService(
        lambda: list(METERS), store=store, clock=clock, scorer=fairly_sure_meter_fault
    )
    s.rebuild()
    s.accept(with_uuids([silent("T1-M03", 0, 7)]))
    [held] = store.latest_verdicts()
    assert held["action"] == "HOLD_AND_RECHECK"
    assert held["firstVerdictAt"] == NOW.isoformat() and held["firstActionAt"] is None
    assert s.incidents[0].first_action_at is None

    clock.now = NOW + timedelta(minutes=16)  # past the 15-minute hold, still silent
    s.tick()
    [acted] = store.latest_verdicts()
    assert acted["action"] != "HOLD_AND_RECHECK"
    assert acted["firstActionAt"] == clock.now.isoformat()
    assert s.incidents[0].first_action_at == clock.now


def test_a_restart_keeps_incidents_whose_meters_went_quiet_over_15_minutes_ago(store):
    # Seen live: restarting the engine closed every incident older than the 15-minute window as
    # "past tracking time while the engine was down", although its meters were still silent and
    # a running engine keeps them open for 45 minutes.
    clock = Clock()
    first = service(store=store, clock=clock)
    first.rebuild()
    first.accept(with_uuids(power_outage_on("T5")))
    clock.now = NOW + timedelta(minutes=20)
    first.tick()
    [before] = first.incidents  # out of the window, still tracked

    second = service(store=store, clock=clock)  # restart 20 minutes in
    second.rebuild()
    [after] = second.incidents
    assert after.incident_id == before.incident_id
    assert count(store, "SELECT count(*) FROM engine.incidents WHERE closed_at IS NULL") == 1

    clock.now = NOW + timedelta(hours=1)  # and it still closes on time afterwards
    second.tick()
    assert second.incidents == []


def test_a_restart_rebuilds_from_the_database_and_keeps_the_incident_id(store):
    clock = Clock()
    first = service(store=store, clock=clock)
    first.rebuild()
    first.accept(with_uuids(power_outage_on("T5")))
    first.accept(with_uuids(network_outage_in_carlton()))
    ids_before = sorted(i.incident_id for i in first.incidents)

    clock.now = NOW + timedelta(seconds=30)
    second = service(store=store, clock=clock)  # a new instance, empty memory
    second.rebuild()
    assert sorted(i.incident_id for i in second.incidents) == ids_before
    # New incidents keep counting up instead of reusing inc-0001.
    assert second._tracker._next_number == 3


def test_a_restart_before_ingest_is_up_keeps_open_incidents(store):
    # The engine and ingest-api restart together; ingest isn't answering yet, so the meter list
    # can't load. The open incident must stay open (not be closed as "aged out") and be picked
    # back up, with its id, as soon as the meter list loads.
    clock = Clock()
    first = service(store=store, clock=clock)
    first.rebuild()
    first.accept(with_uuids(power_outage_on("T5")))
    [before] = first.incidents

    ingest_up = False

    def load():
        if not ingest_up:
            raise ConnectionError("ingest-api not up yet")
        return list(METERS)

    clock.now = NOW + timedelta(minutes=1)
    second = EngineService(load, store=store, clock=clock, topology_refresh=timedelta(0))
    second.rebuild()
    assert count(store, "SELECT count(*) FROM engine.incidents WHERE closed_at IS NULL") == 1

    second.tick()  # still down: nothing changes
    assert count(store, "SELECT count(*) FROM engine.incidents WHERE closed_at IS NULL") == 1

    ingest_up = True
    second.tick()  # meter list loads: rebuild happens now
    [after] = second.incidents
    assert after.incident_id == before.incident_id
    assert after.assessment.result.cause is Cause.POWER


def test_the_close_reason_reaches_the_dashboard_feed(store):
    clock = Clock()
    s = service(store=store, clock=clock)
    s.rebuild()
    s.accept(with_uuids(power_outage_on("T5")))
    clock.now = NOW + timedelta(hours=1)  # past the 45-minute linger
    s.tick()
    [closed] = store.latest_verdicts(include_closed_since=NOW)
    assert closed["closedAt"] is not None
    assert closed["closeReason"].startswith("still silent after 45 minutes")


def test_the_store_reconnects_after_the_database_drops_the_connection():
    # Seen live: restarting Postgres closed the engine's one connection and every query after
    # that failed ("the connection is closed") until the engine itself was restarted.
    if not URL:
        pytest.skip("TEST_DATABASE_URL not set")
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute("DROP SCHEMA IF EXISTS engine CASCADE")
        db.migrate(conn)
    s = EngineStore(psycopg.connect(URL), reconnect=lambda: psycopg.connect(URL))
    pid = s._conn.info.backend_pid
    with psycopg.connect(URL, autocommit=True) as admin:
        admin.execute("SELECT pg_terminate_backend(%s)", (pid,))
    with pytest.raises(psycopg.OperationalError):
        s.highest_incident_number()  # this one hits the dead connection
    assert s.highest_incident_number() == 0  # and this one reconnects
    s._conn.close()


def test_history_lists_every_verdict_oldest_first(store):
    clock = Clock()
    s = service(store=store, clock=clock)
    s.rebuild()
    events = with_uuids(power_outage_on("T5"))
    s.accept(events[:3])
    clock.now = NOW + timedelta(minutes=2)
    s.accept(events[3:])
    found = store.history("inc-0001")
    assert found["openedAt"] and found["closedAt"] is None
    assert len(found["verdicts"]) >= 2
    times = [v["at"] for v in found["verdicts"]]
    assert times == sorted(times)
    assert store.history("inc-9999") is None


def test_an_aged_out_incident_is_closed_in_the_database(store):
    clock = Clock()
    s = service(store=store, clock=clock)
    s.rebuild()
    s.accept(with_uuids(power_outage_on("T5")))
    clock.now = NOW + timedelta(minutes=30)
    s.tick()  # its meters aged out of the window but are still dark: it stays open (v3)
    assert count(store, "SELECT count(*) FROM engine.incidents WHERE closed_at IS NOT NULL") == 0
    clock.now = NOW + timedelta(minutes=60)
    s.tick()  # past the 45-minute linger: closed
    assert count(store, "SELECT count(*) FROM engine.incidents WHERE closed_at IS NOT NULL") == 1
    assert store.latest_verdicts() == []


def test_an_incident_merged_into_a_bigger_one_is_left_out_of_the_dashboard_feed(store):
    from engine.tracker import MERGED_REASON

    outage = network_outage_in_carlton()
    first_two = [outage[0], outage[14]]  # T1-M01 and T2-M01: one meter each, not yet one event
    s = service(store=store)
    s.rebuild()
    s.accept(with_uuids(first_two))
    assert count(store, "SELECT count(*) FROM engine.incidents") == 2
    s.accept(with_uuids(outage))  # the rest of the outage: one cluster takes both in
    reasons = [r[0] for r in store._conn.execute("SELECT close_reason FROM engine.incidents")]
    assert sorted(reasons, key=str) == sorted([None, MERGED_REASON], key=str)
    [shown] = store.latest_verdicts(include_closed_since=NOW - timedelta(hours=1))
    assert shown["cause"] == "NETWORK" and shown["closedAt"] is None
