# engine (Python, FastAPI) · port 8084

Takes silent-meter events, groups them into incidents, scores the likely cause
(power / network / meter fault / tamper), picks the cheapest action by expected cost, and
explains why. Calls Telstra only through telstra-gateway.

    uv sync && uv run pytest && uv run ruff check .
    uv run uvicorn engine.main:app --reload --port 8084

## How a verdict is made

1. **Cluster** (`clustering.py`): meters that went silent in the last 15 minutes, linked by
   transformer and by suburb-and-time. A cluster with no busy transformer (2+ meters and 10%+
   of its meters silent) is split back into single meters, so a dead meter and a few dropouts
   on a noisy night don't add up to one incident. A transformer whose meters said "detached" within 30 s
   (a power cut) is split out of bigger clusters, so it isn't glued to a dying meter next door
   or a network outage in the same suburb.
2. **Signals** (`gateway.py`, through telstra-gateway): is there a listed network outage in the
   suburb; for clusters of up to 3 meters, is each SIM still at its meter's address. A SIM
   found somewhere else = moved (tamper). A SIM found at home with a fresh fix = back online,
   so it drops out of the cluster (a brief dropout, not a dead meter).
3. **Clues** (`clues.py`) and **cause** (`bayes.py`): the v3 model, naive Bayes trained on
   simulated runs. The hand-written v1 rules (`rules.py`) are still there (`SCORER=v1`).
   `SCORER=v4` (`logreg.py`) is logistic regression on the same clues, trained on messy runs:
   it doesn't count the same evidence twice, so its confidence holds up better when the world
   is messier than the twin's defaults (`eval/results/models.md`).
4. **Action** (`decision.py`): cheapest expected cost using the cost table in
   `docs/decision-costs.md`; below 60% confidence it asks a person. A visit to a cluster of up
   to 3 meters that went quiet less than 15 minutes ago is held (`HOLD_AND_RECHECK`): most lone
   dropouts come back, and by then Location Verification knows.
5. **Incidents** (`tracker.py`): stable ids, a history line whenever the verdict changes, and
   an incident whose meters are still dark stays open for 45 minutes after they age out of the
   window, so a tampered SIM that turns up elsewhere later is still caught.
6. **Evidence and summary** (`evidence.py`, `summary.py`): plain lines for the dashboard, and
   an optional Gemini summary that never changes the verdict.

Why each of these, and the numbers behind them: [docs/engine-v3.md](../../docs/engine-v3.md).

## The service

`POST /events` (local) and `POST /pubsub/push` (Cloud Run) take events from ingest-api.
Each batch, and a tick every 30 s, re-scores everything; incidents and verdicts go to the
`engine` schema (migrations run on start), and a restart rebuilds from the stored events.
`GET /incidents` returns the newest verdict of each incident.

| Env var | Default |
|---|---|
| `DATABASE_URL` | empty = no database |
| `GATEWAY_URL` | `http://localhost:8082` |
| `INGEST_URL` | empty = no live service (the meter list comes from ingest-api) |
| `SCORER` | `v3` (the model in `src/engine/models/v3.json`); `v4` = logistic regression (`models/v4.json`); `v1` = the rules |
| `MODEL_PATH` | another model.json instead of the bundled one |
| `LLM_SUMMARY`, `GCP_PROJECT` | optional Gemini summaries |
