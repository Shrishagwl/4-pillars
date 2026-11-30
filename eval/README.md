# eval (Python, offline)

Runs many seeded fault scenarios through the digital twin, feeds the events to the engine and
to two baselines, and measures how well each one finds the real cause. Everything runs in one
Python process with `twin` and `engine` imported as libraries (no services, no network), so
the numbers are the same every time.

    uv sync && uv run pytest
    uv run pillars-eval run          --seeds 50 --out results/   # development seeds 0-49
    uv run pillars-eval ablations    --seeds 50 --out results/
    uv run pillars-eval sensitivity  --seeds 20 --out results/
    uv run pillars-eval holdout                 --out results/   # the final check
    uv run pillars-eval live                    --out results/   # needs `docker compose up`
    uv run pillars-eval models       --seeds 30 --out results/   # v3 vs v4, clean vs messy runs

`run --update-engine-model` also saves the v3 model the engine service ships with.

| File | What it does |
|---|---|
| `sim.py` | Builds a one-fault twin scenario, runs the twin and turns it into a `Run` |
| `systems.py` | What we compare: the engine (v1, v2 or v3), B0 and B1 |
| `runner.py` | Batch runner (#27): every system on the same seeds, results to disk |
| `metrics.py` | Metrics and the results table (#38) |
| `training.py` | Training and calibration examples from separate seeds (#33), v3 |
| `experiments.py` | Ablations, API-improvement tests (#42) and sensitivity tests (#45) |
| `final.py` | Held-out runs with 95% bootstrap ranges, reliability, multi-fault replays |
| `live.py` | The same scenarios through the running services vs the library |
| `models.py` | v3 (naive Bayes) vs v4 (logistic regression), trained and tested on clean and messy runs |

## Systems

- **engine-v1**: the hand-written rules. **engine-v2**: the naive Bayes model.
- **engine-v3**: v2's model plus four fixes, described with the evidence for each in
  [docs/engine-v3.md](../docs/engine-v3.md): Location Verification also tells "back online"
  for small clusters, visits to a lone new meter are held for 15 minutes, incidents whose meters
  are still dark stay open, and a power cut is split out of bigger clusters.
- **B0**: send a technician to any meter silent for 15 minutes, one job per transformer.
- **B1**: the same, but first ask the Outage API about each silent meter's suburb and wait if
  an outage is listed (#34).

- **engine-v4**: v3 with logistic regression in place of naive Bayes, trained on messy runs
  (`SimSettings(messy=True)`: each run draws its own last-gasp share, outage size and spread,
  listing lag, noise level, lost reports and clock jitter). Results: `results/models.md`.

## Which runs are for what

Training 2000-2199, calibration 2200-2299, development 0-999 (layout 42), held out 1000-1199 on
layout 42 plus layouts 9001 and 31337. Nothing was trained or tuned on the held-out runs; they
were run once, at the end. (Before v3, v2 was trained on seeds 1000-1099; it now trains on
2000-2199, so the held-out seeds are clean.)

## Results on held-out runs

Seeds 1000-1199 (200 runs per fault type) on layout 42 and on two layouts nothing else ever
used, 9001 and 31337. Brackets are 95% bootstrap ranges. Full tables, including time to the
right verdict and the baselines: `results/holdout.md`.

**Engine v3, accuracy by fault type**

| Fault | Layout 42 | Layout 9001 | Layout 31337 |
|---|---|---|---|
| Power | 100% (100-100) | 100% (100-100) | 100% (100-100) |
| Network | 98% (96-100) | 100% (100-100) | 98% (96-100) |
| Meter fault | 100% (100-100) | 100% (100-100) | 100% (100-100) |
| Tamper | 96% (94-99) | 98% (96-100) | 96% (94-99) |

**Before and after, all fault types together**

| System | Layout 42 | Layout 9001 | Layout 31337 |
|---|---|---|---|
| engine-v1 accuracy | 79% (76-81) | 79% (76-82) | 79% (76-82) |
| engine-v2 accuracy | 94% (92-96) | 95% (94-97) | 94% (93-96) |
| **engine-v3 accuracy** | **99% (98-99)** | **99% (99-100)** | **99% (98-100)** |
| engine-v1 cost / run | $112 ($98-126) | $116 ($102-131) | $110 ($96-124) |
| engine-v2 cost / run | $1,070 ($1,018-1,121) | $1,109 ($1,054-1,163) | $1,094 ($1,038-1,148) |
| **engine-v3 cost / run** | **$62 ($49-77)** | **$61 ($49-75)** | **$55 ($42-68)** |
| engine-v3 wasted visits / run | 0.10 (0.08-0.12) | 0.10 (0.08-0.12) | 0.09 (0.07-0.11) |
| B0 / B1 accuracy | 25% / 31% | 25% / 31% | 25% / 32% |

- Every fault type is at 96% or better on every layout, and cost is below v1's (and below the
  $89 target) on all three. The layouts agree: on any fault type the layouts are within 2
  points of each other. Tamper (96-98%) is now the weakest type.
- These are after the storm-night clustering fix (#129). Before it: 97-99% overall, network
  94-98%, $63-75 per run. The fix stops lone meter faults and blips on a busy transformer being
  chained into one incident.
- v1's weak spots were tampers (43-44%) and meter faults (73%); v2's was cost (1.7 wasted
  visits per run) and tampers (82-84%).
- **Speed**: a power cut is called right in a median of 30 s (90th percentile 30 s), a network
  outage in 210 s (210 s; 30 s slower than before #129), a meter fault in 210 s (270 s). Tampers are called in a median of
  60 s but the 90th percentile is 24-25 minutes: when the unplugged meter sends no last gasp,
  the engine has to wait until Location Verification sees the SIM somewhere else.
- **Stuck on a wrong verdict**: 0-3.5% of runs per fault type (never for power or meter faults;
  tamper is the highest at 2.5-3.5%, network 0-2%). For tampers these are meters that sent no last gasp and whose SIM was
  never seen moving, which look exactly like a meter fault.
- **Reliability** (final verdicts, all held-out layouts): "about 78% sure" was right 96% of the
  time (626 runs), "over 90%" was right 100% (1,773 runs); only one verdict was under 70%. The lone-meter group ("about
  78%") is under-confident, which is the safe direction.

## Development results (seeds 0-49 on layout 42, `results/summary.md`)

| System | Accuracy | Wasted visits / run | Cost / run | Brier |
|---|---|---|---|---|
| engine-v1 | 83% | 0.00 | $85 | 0.339 |
| engine-v2 | 97% | 1.73 | $1,118 | 0.051 |
| engine-v3 | 98% | 0.10 | $60 | 0.051 |
| B0 | 25% | 3.75 | $2,988 | 1.500 |
| B1 | 26% | 3.00 | $2,542 | 1.470 |

By fault type (accuracy): v1 72% meter fault / 100% network / 100% power / 60% tamper; v2 96 /
100 / 100 / 92; v3 100 / 98 / 100 / 94. These differ from the README before v3 because the twin
now sits on real suburbs (#26) and uses calibrated settings (#23).

## What else was tested

- **Ablations** (`results/ablations.md`, v3 with one clue removed and the model retrained): the
  last-gasp clue matters most (98% to 74% without it), then Location Verification (to 89%).
  Removing size, worst transformer, spread, burst, duration or the outage clue leaves accuracy
  at 98% and cost at $60, the same as the full model: those clues overlap with each other.
  Without the last-gasp clue cost goes up to $150 and a quarter of the runs are wrong. So no
  clue improves the results by being removed.
- **Proposed API changes** (`results/api_improvements.md`, v1 and v2): exact outage areas take
  v1 from 83% to 90%. A restore event alone doesn't cut v2's wasted visits (1.73 either way),
  because v2 sends someone before the meter comes back; knowing it came back only pays off if
  the engine waits, which is what v3's hold does with today's API.
- **Sensitivity** (`results/sensitivity.md`, v3 trained once on the defaults, 20 seeds per
  setting): v3 stays at 95-99% for a last-gasp share from 0.25 to 1.0, 98-99% for detection
  delays from 30 s to 10 min and Outage API delays from 0 to 30 min. It drops in two places, both
  far from the defaults: with no last gasps at all (74%), and at 60 background dropouts an hour
  (81%, $947 per run, because 10% of returning SIMs don't get a fresh Location Verification
  fix and get a visit). At 15 dropouts an hour it is still 98% but $240 per run.
- **Stress cases** (`tests/test_stress.py`): two faults at once next to each other, a power cut
  inside a suburb with a network outage, a five-transformer outage, a tampered meter on a noisy
  day (3 seeds), and duplicated, shuffled events. v3 gets every fault right in all of them.
- **Calibration**: see the held-out reliability above (current), and
  [docs/engine-v3.md](../docs/engine-v3.md) for how confidence is produced.
- **"Not checked" is not evidence** (#106): when the engine didn't ask a Telstra API (the gateway
  was down, or Location Verification isn't asked for groups of 4 or more meters), that clue is
  now left out instead of scored as a value. Scoring it leaked group size into the model and made
  four unrelated dropouts on a noisy day look like a 100%-sure network outage. Held-out results
  before the change were 98% / 99% / 98% accuracy and $72 / $65 / $56 per run; network was the
  type that relied on the leak (96% / 100% / 98% before, 94% / 98% / 94% now).
- **Live vs library**: the same four scenarios (power, network, meter fault, tamper) played
  through the running services (twin -> telstra-fake -> ingest-api -> engine) gave the same
  verdict as the library run for all four (`results/live_vs_library.md`, `pillars-eval live`,
  Docker Compose, clean database), with no error logs. The first attempt differed on the
  tamper: the cases ran back to back and the tamper landed on a meter the earlier network
  outage had already taken offline, so the engine rightly kept calling it NETWORK. Each case
  now gets its own part of the map.
- **Live on Cloud Run** (`results/live_vs_library_cloud.md`): the same four cases on the
  deployed services (twin -> telstra-fake -> ingest-api -> Pub/Sub -> engine, Cloud SQL), run
  with `gcloud run services proxy` for the private twin and engine:
  `pillars-eval live --twin http://localhost:18085 --engine http://localhost:18084`. Same
  verdict as the library for all four, and no error logs.

## Read the numbers with these limits in mind

- **It's all the twin.** The models are trained and tested on the twin (different seeds and
  layouts); the scores show what the engine does on the twin, not on real meters. Where the
  twin's settings come from, and which are estimates, is in `docs/twin-calibration.md`. The two
  that matter most are guesses: how long brief dropouts last (the 15-minute hold rests on it)
  and how often Location Verification gets a fresh fix (90%).
- **The stale outage listing is added by the eval, not the twin.** A quarter of non-network
  runs get an older outage still listed for the same suburb, to test the "check the Outage
  API" rule. Set `stale_outage_rate=0` to switch it off.
- **Scoring rule added for v3:** the new `HOLD_AND_RECHECK` action, if still running when a run
  ends, costs the same delay share as a manual review without the operator's time. No dollar
  value changed; they all come from `docs/decision-costs.md` (#8).
