# How the Telstra APIs drive the system

Every smart meter talks over a Telstra SIM, so the network sees things the power company can't.
We use three of the four hackathon APIs, and each one answers a different question. None of them
is just shown on a screen: they are inputs to the decision.

![Architecture](architecture.png)

## 1. Loss of Connectivity: "which meters just went quiet, and how?" (the signal)

- We subscribe every meter's SIM. When one drops off, Telstra calls our ingest-api with the
  phone number, the time and a reason code.
- The reason code matters as much as the event. A meter that loses power usually gets a "last
  gasp" out (the SIM detaches cleanly). A broken meter or a network problem shows up as a
  detection timeout or a purge instead.
- The engine groups meters that went quiet together and checks them against the grid: if most
  of one transformer's meters sent a last gasp within 30 seconds, that's almost certainly a power
  cut on that transformer.
- **Evidence it matters:** if we take the reason code away from the model, accuracy drops from
  98% to 74% (`eval/results/ablations.md`). It is the single most important signal.

## 2. Network Availability: "is Telstra already aware of an outage here?" (insight)

- For each group of silent meters the engine asks once per suburb whether there's a current
  Telstra outage, and uses the outage's area when Telstra gives one (`affected_area`).
- If the meters sit inside a known outage, the cheapest action is to wait for Telstra instead of
  sending a crew, and the verdict says so with Telstra's own outage record as evidence.
- Stale listings are a real trap: an outage that ended an hour ago can still be listed. Our
  evaluation deliberately leaves old outages listed in a quarter of runs to make sure the engine
  doesn't blindly trust them.
- **Honest note:** in our tests the spread of a cluster across suburbs carries much of the same
  information, so removing this API alone barely changes accuracy. Its value is the confirmation
  from Telstra in the evidence, which is what an operator needs before deciding not to send a crew.

## 3. Location Verification: "is this meter's SIM still where the meter is?" (insight)

Used for small groups (up to 3 meters), where the hard cases are:

- **Tamper:** a meter that's been unplugged and moved turns up somewhere else, so Location
  Verification says FALSE. That's the only signal that separates a tamper from a dead meter.
- **It came back:** today's Loss of Connectivity API has no "back online" event. But a SIM that's
  back online at home gets located with a fresh fix (TRUE), while a dead meter's SIM can't be
  located at all. We ask with `maxAge` set to how long the meter has been quiet, so an old
  location doesn't count.
- Combined with a 15-minute hold for lone meters, this stopped almost all wasted visits to meters
  that drop out for a few minutes and come back.
- **Evidence it matters:** without Location Verification accuracy drops from 98% to 88% and
  avoidable cost goes up from $83 to $112 per run (`eval/results/ablations.md`).

## Putting them together (decision and action)

The engine turns these signals into clues (last gasps, how many meters, worst transformer,
spread across suburbs, outage listed, SIM location, how long they've been dark) and scores the
four causes with a calibrated naive Bayes model. Then it picks the action with the lowest
**expected cost** using real Victorian prices (Jemena's published fees and the regulator's value
of customer reliability, see `docs/decision-costs.md`): send a power crew, wait for Telstra, send
a meter technician, send the tamper team, hold and recheck, or ask a human when it isn't sure.
Every verdict comes with the evidence and a plain-English summary.

## How it talks to Telstra

All Telstra calls go through one small service, `telstra-gateway`: it gets and caches the token,
sends the headers Telstra requires (including a `correlation-id` per call), retries throttling and
server errors, caches each suburb's outage answer for a minute, and logs one line per call with
the incident it was for. It has three modes:

- `fake`: our stand-in built from the public API docs, which the digital twin drives (the
  sandbox only answers for its fixed example suburbs, so it can't play out our outages)
- `sandbox`: Telstra's TDev sandbox. Tested on Cloud Run: Network Availability and Location
  Verification both answered through the gateway
- `real`: production, a config change once there's access

## What we'd ask Telstra to add

The first two come from our API-improvement tests (`eval/results/api_improvements.md`); the
third is an idea we didn't measure:

1. **A "back online" event in Loss of Connectivity.** We work around it with Location
   Verification and a hold, but a restore event would let the engine stop waiting sooner and
   would cut calls to Location Verification.
2. **Outage areas on every Network Availability record.** With exact areas for every outage,
   our rule-based engine went from 83% to 90% accuracy.
3. **A batch Location Verification call.** One call for a handful of SIMs instead of one each.
