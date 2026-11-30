# FAQ

Questions we expect from a Telstra exec walking past the stand, and from a distributor's head of
operations who would actually have to run it. Short answers, with links to the detail.

## The short ones

**What does it do?**
When smart meters stop reporting, it works out why (a power cut, a Telstra network outage, a
broken meter or tampering) and recommends who to send, if anyone. Today the usual rule is to wait
about 15 minutes and then send a technician to every meter that's still quiet.

**Which Telstra APIs does it use, and for what?**
- Loss of Connectivity tells us which meters went quiet and how. A "last gasp" (power lost)
  looks different from a plain dropout.
- Network Availability tells us whether Telstra already knows about an outage in that area.
- Location Verification tells us whether a lone meter's SIM is still at the meter's address. A
  SIM that has moved is a strong sign of tampering.

See [how-the-apis-drive-it.md](how-the-apis-drive-it.md).

**Is the AI making the decision?**
No. The cause and the recommended action come from a small statistical model (naive Bayes)
trained on simulated runs, plus fixed rules for when to wait and when to hand over to a person.
Gemini is optional, and it only rewrites the finished verdict as plain English and drafts a
customer notice. It can't change the cause, the confidence or the action; there's a test for
that (`services/engine/tests/test_summary.py`).

**How accurate is it?**
98-99% right cause on runs the model never saw, and at least 96% for every fault type. See the
results table in [use-case-and-impact.md](use-case-and-impact.md) and
[eval/README.md](../../eval/README.md). All of that is on a simulation, not on real meters (see
below).

**Is this real data?**
No. The meters run on a digital twin placed on four real Melbourne suburbs, and the Telstra calls
go to the hackathon sandbox, which gives mocked answers. The gateway does call the real sandbox
endpoints from Cloud Run. Real accuracy needs a pilot.

**What's in it for Telstra?**
Every meter would be a Loss of Connectivity subscription, and every unclear incident would mean
Network Availability and Location Verification calls. Electricity distributors run millions of
SIMs.

## Running it day to day (head of operations)

**Who presses the button?**
The operator. The engine only recommends; the dashboard's button records the decision. The
summary text says "Recommended: ...", never that someone has been sent.

**What happens when it isn't sure?**
It says so. The card shows how likely each of the four causes is, not just the top one, and the
evidence that pushed it there. When the engine isn't confident enough, the action is "an operator
needs to review it". A
single meter that drops off is held for 15 minutes first, because most of those come back by
themselves.

**What if Telstra's APIs are down?**
The engine still decides, using Loss of Connectivity alone, and the evidence says which checks
weren't done. A check that wasn't done is not counted as evidence either way. Before #106 it was,
and that could push a group of meters towards "network outage" just because a check was skipped.

**What if the engine or a server restarts in the middle of an incident?**
On start-up the engine replays the stored meter events and picks up the open incidents where they
were, including ones whose meters went quiet more than 15 minutes ago (#109). If it starts
before the meter list is ready, it waits and retries instead of dropping them (#98). An incident
that ended while it was down is closed with that reason (#100).

**What if the dashboard is showing old data?**
If the browser loses its live connection, the dashboard says "Lost the connection to the backend,
retrying..." until it's back. If the engine itself stops answering, ingest-api tells the dashboard
when it happened (#104); showing that as a warning on screen is still to do (see the roadmap). If
Telstra's clock runs a few minutes ahead of ours, events are still counted straight away instead of
being ignored (#107).

**Can I see what happened on an incident afterwards?**
Yes, through the API. Every verdict the engine gave (cause, confidence, action, summary, time) is
stored, and operator actions can be recorded with it. `GET /incidents/{id}/history` returns both in
time order (#103), and the live feed lists incidents closed in the last hour with the reason (#100).
The dashboard doesn't show that history or the closed list yet, and its buttons don't record
anything yet (see the roadmap).

**What times are shown?**
Melbourne time (AEDT/AEST) on the dashboard and in the evidence text. The API stores UTC.

**How much will it cost to run?**
The prototype is a handful of small Cloud Run services and one Postgres database in
`australia-southeast2` (Melbourne). We haven't costed a production deployment.

**Can we change the hold time or the costs?**
Yes. They're settings, not code: the hold time, the costs in
[docs/decision-costs.md](../decision-costs.md) and the confidence threshold.

**Who can change things?**
Anyone can read. Writes (recording an action, starting a demo scenario, loading meters) need an
admin key. That's fine for a demo, but it isn't per-user login. See the roadmap.

**What if the engine is wrong?**
The operator decides, not the engine: every recommendation needs a button press, and the
operator can send someone straight away instead of waiting out a hold ("Send now"). Each verdict
shows the evidence behind it and how likely the other causes are. The backend can record what the
operator did (#103); wiring the dashboard's buttons to it is on the roadmap. The engine doesn't yet
learn from what the crew actually found.

**Does it scale to 1.4 million meters?**
We haven't tested it at that size. The work grows with the number of meters that are *silent*,
not the number installed: it groups the silent ones and asks Telstra about each group. The
prototype runs one engine instance holding recent events in memory, with Postgres behind it. For
a whole distributor we'd split the engine by depot area and load-test it first.

**What about privacy?**
It stores meter IDs, SIM numbers (MSISDNs), suburb and postcode, and a rough location for the map.
It stores no customer names, addresses or usage data. Location Verification only answers "is the
SIM within this radius of the meter's address", so we never get a SIM's actual location. All of
it stays in Google Cloud `australia-southeast2` (Melbourne), and the Telstra credentials live in
Secret Manager.

**How would it plug into our OMS/ADMS and work orders?**
It doesn't yet. Today the output is the dashboard plus a JSON API (`GET /incidents`, a live
stream, and per-incident history). Raising a work order would mean calling your OMS when the
operator presses the button. That's the first integration we'd build in a pilot.

**What's the uptime?**
We don't have a figure. It runs on Cloud Run, so a crashed service gets restarted, and the engine
rebuilds its state from the database when it does.

**What would it take to add a new area (say, 5,000 meters in Frankston)?**
- Load the meter list (meter ID, SIM number, transformer, suburb, postcode, location) through
  `POST /meters`.
- Subscribe those SIMs to Loss of Connectivity.
- Check the costs in [docs/decision-costs.md](../decision-costs.md) still fit.

The engine takes the area from the meter list, so it needs no change. The dashboard's title and
map frame are still set to the four demo suburbs and would need a small change. The suburb shapes
are only used by the simulation.

**Can it answer "why did customers on transformer T-07 wait 3 hours on 14 March?"**
Partly. For each incident it keeps when it opened and closed, every verdict with its evidence and
time, and every operator action. What's missing is who pressed the button (it says "operator"
until there are named logins) and what the crew found on site.

