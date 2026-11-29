# What it doesn't do yet

Here is what we know is missing or rough, roughly in the order we'd fix it. None of it is
hidden: each item is something we hit while testing the prototype like an operator would.

## Before a pilot

- **It has only been tested on a simulation.** The twin's settings come from public sources
  where they exist, but two that matter are estimates: how long brief dropouts last, and how
  often Location Verification gets a fresh fix ([twin-calibration.md](../twin-calibration.md)).
  A month in "advice only" mode on real meters is the real test.
- **The Telstra APIs are the hackathon sandbox**, which gives mocked answers. We haven't seen
  production latency, rate limits or error rates. Callbacks in Telstra's format have been
  posted manually to Cloud Run and followed through Cloud SQL, Pub/Sub and the engine to the
  live dashboard. That is a backend test, not a captured SIM disconnect. The Telstra sandbox
  subscription has not been confirmed. With a fresh portal token, a request for the supplied
  SIM and our callback returned 201, but listing still returned only five example subscriptions.
  Looking up the returned ID showed an example.com callback instead of ours, so that response
  does not confirm the subscription was stored. We have not observed an automatic sandbox
  callback. A real SIM event needs
  [closed-beta access](https://dev.telstra.com/apis/iot-loss-of-connectivity-api/Getting%20Started).
- **No per-user login.** Writes need one shared admin key. A real control room needs named
  users, roles, and an audit trail tied to a person rather than to "operator".
- **An operator can't close an incident.** If meters are still silent after 45 minutes, the
  engine stops tracking the incident ("still silent after 45 minutes; no longer tracked") and
  it leaves the open list. There should be an explicit "resolved / still investigating" step
  instead.

## Operator experience

- **The customer notice is a draft only.** It is written for power cuts and nothing sends it.
  Network outages and meter faults get no notice text.
- **Some controls on the dashboard aren't wired up yet:** search, notifications, the account
  menu, Replay and Override. Scenarios, Evaluation and Inject fault are connected; fault
  injection needs the demo key.
- **The dashboard doesn't use some of what the backend already does.** The buttons don't record
  the operator's action yet (the API does, #103); the engine-down warning (#104), the closed-in-the-
  last-hour list (#100) and the per-incident history aren't shown; the title and map frame are set
  to the four demo suburbs.
- **The action history is stored but not shown in full.** The API returns every verdict and
  action for an incident; the dashboard doesn't have a timeline view for it yet.
- **No export for revenue protection.** They can filter the queue to tampers and read each
  incident's evidence, including the Location Verification answer, but there's no list to export
  or print for a manager. A CSV of tamper incidents with their evidence and history would be the
  cheap version.
- **Only one area.** The map, the meter list and the models cover four neighbouring suburbs.
  Adding a suburb means loading its meters; nothing is hard-coded. But we haven't tested a
  network of hundreds of thousands of meters.

## The engine

- **It doesn't learn from what crews find.** Its model is trained on simulated runs. A pilot
  should feed back "what the crew actually found" and retrain.
- **Tampering without a last gasp is slow.** If an unplugged meter sends no last gasp, the
  engine has to wait until Location Verification sees the SIM somewhere else. The 90th
  percentile for those cases is about 25 minutes.
- **Very noisy days cost more.** At 60 background dropouts an hour, accuracy drops to about 72%
  and cost rises, because returning SIMs don't always get a fresh location fix
  ([eval/README.md](../../eval/README.md), sensitivity).
- **A fault under a Telstra outage can't be seen.** If a cell is already down, the meters under it
  have already lost signal, so a power cut or a broken meter there sends no new Loss of
  Connectivity event. It shows up only once the network is back. In the storm-night scenario
  (`services/twin/scenarios/storm-night.yaml`, 5 seeds) the engine got 24 of 30 faults right. The
  misses were this case, plus a meter fault on a transformer that had also tripped (folded into
  the power cut) and lone meter faults on a noisy evening called tampering.
- **A storm night means a long list.** The same scenario gives about 30 incidents, most of them
  short dropouts. The queue isn't sorted by size or urgency yet, and nothing groups related
  incidents.
- **Lone meters are under-confident.** The engine is right more often than it says for single
  meters. That's the safe direction, but it means more manual reviews than needed.

## What we'd ask Telstra for

See [how-the-apis-drive-it.md](how-the-apis-drive-it.md#what-wed-ask-telstra-to-add): exact
outage areas from Network Availability, and a restore event on Loss of Connectivity.
