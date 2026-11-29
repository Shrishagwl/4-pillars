# Use case, outcomes and impact

## Who it's for

Electricity distributors (in Victoria: Jemena, CitiPower/Powercor, AusNet, United Energy) run
millions of smart meters, and every one reports over a mobile network. Their outage desk uses
meters going quiet as an early sign of trouble.

## The problem

When meters stop reporting, the outage desk sees the same thing for four very different causes:

| Cause | What it needs | What a wrong guess costs |
|---|---|---|
| Power cut | A power crew, fast | Customers left in the dark longer |
| Telstra network outage | Nothing; wait for Telstra | A crew sent to a fault that isn't theirs |
| Meter fault | A technician, not urgent | A wasted visit, or a meter read by hand for months |
| Tamper | The revenue protection team | Power used and never paid for |

The easy rule, "send someone when a meter is silent for 15 minutes", sends people out for
network outages and meters that come back by themselves, and it's slow for real power cuts.

## What we built

A system that listens to Telstra's network signals, lines them up with the power grid and decides,
within seconds to minutes, which of the four it is, how sure it is, why, and what to do (see
`how-the-apis-drive-it.md`). It runs as five small services on Google Cloud (Cloud Run, Pub/Sub,
Cloud SQL), and the same code runs on a laptop with Docker.

We couldn't get thousands of real meters, so a digital twin plays them: 20 transformers and
1,700 to 2,000 meters (depending on the layout) placed on real Melbourne suburbs (Coburg, Brunswick, Brunswick West, Pascoe Vale
South, from ABS boundaries), with power cuts, network outages, meter faults, tampers and everyday
noise like brief dropouts. Every injected fault has a known true cause, so we can measure the
engine instead of just demoing it.

## Results (held-out runs)

Measured on 200 runs per fault type, on seeds and grid layouts the model never saw while we were
building it, with 95% bootstrap ranges (`eval/results/holdout.md`):

| | Send someone to every silent meter | Our first version (rules) | **4 Pillars (final)** |
|---|---|---|---|
| Right cause | 25% | 78-79% | **97-99%** |
| Every fault type at least | - | 43% (tampers) | **94% (network)** |
| Avoidable cost per incident | $2,864-3,038 | $115-123 | **$63-75** |
| Wasted visits per incident | about 3.6 | 0.0 (sent to manual review) | **0.1** |
| Power cuts identified as power cuts | never (sends technicians after ~18 min) | 98% | **100%, median 30 s** |

- **97% less avoidable cost** than sending someone to every silent meter, and about 40% less
  than our own first version while getting far more right.
- **Power cuts are called in a median of 30 seconds.** The 15-minute rule never recognises a
  power cut at all; it just starts sending technicians to individual meters after about 18
  minutes.
- **Calibrated confidence:** when the engine says it's over 90% sure, it was right 100% of the
  time on held-out runs, and the few verdicts under 70% were mostly wrong, which is exactly when
  it hands over to a human.
- We tested what breaks it: two faults at once next to each other, a power cut inside a network
  outage, a five-transformer outage, tampering on a noisy day, duplicated and shuffled events.
  It got every fault right in all of them (`eval/tests/test_stress.py`).

"Avoidable cost" is what each decision cost compared with a perfect decision, using published
Victorian prices: Jemena's $654 fee for a wasted site visit, its field-crew rates, and the
regulator's value of customer reliability ($55.10 per kWh not supplied). Where we had to guess,
`docs/decision-costs.md` says so.

## What that could mean for a distributor (illustration)

The per-incident numbers above are measured. The yearly figure below is an **illustration with
an assumed volume**, not a forecast:

- If one distributor's outage desk handled 100 silent-meter incidents a month, the gap between
  "send someone every time" (~$2,950) and 4 Pillars (~$70) is about **$290,000 a month in avoided
  wasted visits and delay**, before counting faster restoration for customers.

## Limits we're upfront about

- **It's tested on a simulation.** The twin's settings come from public sources where they exist,
  and two important ones are estimates: how long brief dropouts last (the 15-minute hold depends
  on it) and how often Location Verification gets a fresh fix. `docs/twin-calibration.md` lists
  every setting and where it came from.
- **The Telstra APIs we used are the hackathon sandbox**, which gives mocked answers. The gateway
  works against it on Cloud Run, but real accuracy needs a pilot on real meters.
- The full list of what's missing or rough, with what each would take, is in
  [roadmap.md](roadmap.md).

## Path to a pilot

1. Pick one depot area (a few thousand meters) and subscribe their SIMs to Loss of Connectivity.
2. Run the engine in "advice only" mode next to the outage desk for a month and compare its call
   with what crews actually found.
3. Tune the hold time and costs to the distributor's own numbers (they're config, not code).
4. Turn on automatic actions for the confident cases, keep humans for the rest.

For Telstra this is demand for the IoT network APIs from a sector with millions of SIMs: every
meter is a Loss of Connectivity subscription, and every unclear incident is a Network
Availability and Location Verification call.
