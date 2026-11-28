"""Live vs library: the same scenario through the running services and through the engine library.

The twin service plays a scenario into telstra-fake, ingest-api and the engine (the live path);
here we replay the very same twin run through the engine as a library. Both should reach the
same verdict for every fault. Needs the stack running (`docker compose up`).

    uv run pillars-eval live --twin http://localhost:8085 --engine http://localhost:8084
"""

import json
import time
import urllib.request
from dataclasses import dataclass

from twin.grid import build_twin
from twin.run import run_scenario
from twin.scenario import parse_scenario

from .final import cause_of, replay
from .sim import SimSettings
from .training import train_v3, v3_system


# Short versions of each fault, so a live run takes minutes, not half an hour: Telstra lists
# the network outage after 1-2 minutes and the tampered SIM turns up after 2-3. The cases run
# one after another on the same stack, and an incident whose meters are still dark stays open,
# so each case gets its own part of the map: one case must not land on meters another one
# already took offline (that happened on the first try: the tamper picked a meter inside the
# network outage, and the engine rightly kept calling it NETWORK).
def cases(twin_seed: int = 42) -> list[tuple[str, dict]]:
    twin = build_twin(twin_seed)
    by_suburb: dict[str, list] = {}
    for m in twin.meters:
        by_suburb.setdefault(m.suburb, []).append(m)
    network_suburb = "Pascoe Vale South"
    power = next(
        t.id for t in twin.transformers if {m.suburb for m in twin.meters_on(t.id)} == {"Brunswick"}
    )
    coburg = [m for m in by_suburb["Coburg"] if m.transformer_id != power]
    return [
        ("power", {"kind": "power", "at_min": 2, "transformer": power}),
        ("network", {"kind": "network", "at_min": 2, "suburb": network_suburb,
                     "notice_lag_min": [1, 2]}),
        ("meter_fault", {"kind": "meter", "at_min": 2, "meter": coburg[0].meter_id}),
        ("tamper", {"kind": "tamper", "at_min": 2, "meter": coburg[len(coburg) // 2].meter_id,
                    "reappear_after_min": [2, 3]}),
    ]  # fmt: skip


def _call(method: str, url: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        url, data=data, method=method, headers={"content-type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.loads(res.read() or b"null")


@dataclass
class Comparison:
    case: str
    seed: int
    truth: str
    library: str | None
    live: str | None

    @property
    def same(self) -> bool:
        return self.library == self.live


def scenario(name: str, fault: dict) -> dict:
    return {"name": f"live-{name}", "twin_seed": 42, "duration_min": 20, "faults": [fault]}


def compare(
    twin_url: str,
    engine_url: str,
    seed: int = 1,
    settle_s: int = 90,
    only: set[str] | None = None,
) -> list[Comparison]:
    system = v3_system(train_v3(SimSettings()))
    results = []
    for name, fault in cases():
        if only and name not in only:
            continue
        data = scenario(name, fault)
        library_run = run_scenario(parse_scenario(data), seed)
        library = replay(library_run, system)

        _call("POST", f"{twin_url}/scenarios", {"scenario": data, "seed": seed})
        while _call("GET", f"{twin_url}/scenarios/current")["state"] in {"preparing", "playing"}:
            time.sleep(5)
        time.sleep(settle_s)  # let the engine's 30-second ticks catch up
        live = _call("GET", f"{engine_url}/incidents?closed_within_minutes=120")["incidents"]

        for truth in library_run.answer_key:
            ids = set(truth.meter_ids)
            best = max(live, key=lambda i: len(ids & set(i["meterIds"])), default=None)
            live_cause = best["cause"] if best and ids & set(best["meterIds"]) else None
            lib = cause_of(library, truth.meter_ids)
            results.append(
                Comparison(name, seed, truth.cause.value, lib.value if lib else None, live_cause)
            )
    return results


def markdown(rows: list[Comparison]) -> str:
    lines = ["| Case | Seed | Truth | Library | Live | Same |", "|---|---|---|---|---|---|"]
    for r in rows:
        same = "yes" if r.same else "NO"
        lines.append(f"| {r.case} | {r.seed} | {r.truth} | {r.library} | {r.live} | {same} |")
    return "\n".join(lines)
