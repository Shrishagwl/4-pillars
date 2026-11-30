# Demo video script (about 3 minutes)

Aim: show the system deciding live, then show the numbers. Record the screen at 1080p, talk over
it, upload to YouTube as **Unlisted** and put the link in the Drive folder.

## Before recording

Record the live site, **https://pillars-514405.web.app**: it shows the real cloud deployment
(Firebase + Cloud Run in Melbourne). On the Scenarios page, paste the team's demo key once (ask
whoever has `four-pillars-ingest-admin-key`), then "Inject fault" works from the Overview. If
there's leftover activity, press Stop on the Scenarios page and wait a minute so the map is quiet.

Backup if the cloud is having a bad day: `docker compose up --build` and use
http://localhost:3000 (the README's "Run a demo" has the `curl` commands).

Have the dashboard and `docs/submission/architecture.png` open. Each fault takes a few minutes to
play out, so trigger it, keep talking, and cut the waiting in editing.

## Scenes

| Time | Show | Say (roughly) |
|---|---|---|
| 0:00-0:20 | Title slide or the architecture diagram | "Every smart meter has a Telstra SIM. When meters go quiet, the power company sees the same thing whether the power's out, Telstra's network is down, the meter's broken or someone's tampered with it. Each needs a different crew. We're 4 Pillars, and we built a system that works out which one it is." |
| 0:20-0:45 | Architecture diagram, point along Signal → Insight → Decision → Action | "Telstra's Loss of Connectivity API tells us which SIMs dropped and how. We line that up with the power grid, ask Network Availability whether Telstra has an outage there, and Location Verification whether a meter's SIM is still at home. The engine scores four causes and picks the cheapest action." |
| 0:45-1:25 | Overview: "Inject fault" → Power outage → Inject now; then watch the map | "The digital twin has about 1,700 meters on real Melbourne suburbs. I'll cut the power to one transformer." Dashboard: incident appears. "Within about 30 seconds it says power cut, on that transformer, here's the evidence: most of its meters sent a last gasp at the same time, and there's no Telstra outage listed. Action: send a power crew." |
| 1:25-1:55 | "Inject fault" → Network outage | "Now a Telstra outage. Same symptom, meters going quiet, but spread across a suburb and not tied to one transformer, and Telstra lists the outage. Verdict: network. Action: don't send anyone, wait for Telstra. That's a truck that doesn't go out." |
| 1:55-2:20 | "Inject fault" → Tamper; open the incident's Details for the evidence | "The hard one. A single meter goes quiet: is it broken or tampered? The engine holds for a few minutes instead of sending someone straight away, then Location Verification says the SIM is somewhere it shouldn't be. Tamper: send the revenue protection team, not a meter tech." |
| 2:20-2:45 | The Evaluation tab (accuracy chart, then the results table) | "We didn't just demo it, we measured it. On thousands of simulated outages the model never saw: right 97 to 99% of the time, every fault type 94% or better, and avoidable cost per incident down from about $2,900 for 'send someone every time' to $75 or less." |
| 2:45-3:00 | Back to the diagram or the team | "It runs on Google Cloud today, it already talks to Telstra's sandbox, and it's ready to pilot on a real depot. Thanks." |

## Tips

- Zoom the browser to 110-125% so text reads on a laptop.
- If a fault takes longer than expected, keep talking over the diagram and cut later.
- Say "simulated" once, clearly: the meters are the twin's, the decisions are real.
