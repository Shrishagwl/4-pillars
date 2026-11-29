# Engine v3: what changed and why

v2 was accurate but expensive: it sent a technician to every meter that dropped off the network
for a few minutes and then came back, because when the timeout report arrives, a brief dropout
looks exactly like a dead meter. v1 was cheap mainly because it sent those to manual review, and
it got meter faults and tampers wrong much more often. v3 keeps v2's model and fixes the reasons
it was wasteful or wrong. Each change below was chosen on training or development runs only;
the held-out runs were looked at once, at the end (`eval/results/holdout.md`).

## Which runs are for what

| Seeds | Layout | Used for |
|---|---|---|
| 2000-2199 | 42 | training (the model's counts); 2000-2099 also for the hold-time sweep |
| 2200-2299 | 42 | calibration (the model's temperature) |
| 0-999 | 42 | development: what we looked at while improving the engine |
| 1000-1199 | 42, 9001, 31337 | held out: only for the final check |

`training_examples` refuses to train on the held-out seeds or layouts. Before this change v2 was
trained on seeds 1000-1099; it is now trained on 2000-2199, so those seeds are clean.

## The changes

**1. Location Verification also says "it came back".** Today's Loss of Connectivity API has no
"back online" event, but Location Verification does tell the difference for a single meter: a
SIM that is online again at its address gets located (TRUE, with a fresh fix), a dead meter's
SIM can't be located at all, and a tampered one is somewhere else (FALSE). For clusters of up to
3 meters, a SIM found at home with a fix newer than when it went quiet now drops out of the
cluster. The gateway asks with `maxAge` set to how long the meter has been silent, so an old fix
doesn't count. (In the evaluation, Location Verification gets a fresh fix 90% of the time, the
same rate as noticing a moved SIM; no public figure exists.)

**2. Hold before sending anyone to a lone meter.** A cluster of up to 3 meters that went quiet
less than 15 minutes ago keeps its verdict but gets `HOLD_AND_RECHECK` instead of a visit,
unless Location Verification already says the SIM moved. If the meter comes back it drops out;
if not, the visit goes ahead at 15 minutes. The hold time was picked on training seeds
2000-2099 (v2's model plus change 1, at the time it was chosen; not re-run since):

| Hold | Accuracy | Cost per run | Wasted visits per run |
|---|---|---|---|
| none | 95% | $1,138 | 1.75 |
| 5 min | 95% | $626 | 0.96 |
| 10 min | 95% | $215 | 0.33 |
| 15 min | 95% | $19 | 0.01 |
| 20 min | 95% | $18 | 0.00 |

Accuracy doesn't move, because the verdict stays the same during the hold. 15 minutes is the
shortest hold that gets almost all of the saving. It rests on the twin's assumption that brief
dropouts last 1 to 15 minutes (an estimate, see `docs/twin-calibration.md`); if real dropouts
are longer, the hold should be too. In the cost table a hold that is still running when a run
ends costs the same delay share as a manual review, without the operator's time. No dollar
value in `docs/decision-costs.md` changed.

**3. A dark meter's incident stays open.** An incident used to close as soon as its meters aged
out of the 15-minute clustering window, even though they were still silent. A tampered SIM
usually turns up elsewhere 5 to 30 minutes after the meter is unplugged, so v2 had often closed
the incident (as a meter fault) before Location Verification could see the move. An incident
whose meters are still dark now stays open, and keeps re-checking, for 45 minutes. On
development seeds this took tamper misses from 10 in 100 runs to 3; the 3 left timed out with no
last gasp and Location Verification never saw the SIM, so they look exactly like a meter fault.

**4. A power cut is pulled out of bigger clusters.** Meters in the same suburb that go quiet
within 2 minutes of each other are linked, which is right for a network outage but used to glue
a power cut to a meter dying next door, or to a network outage in the same suburb. A transformer
where at least half of its still-online meters (and at least 3) say "detached" within 30
seconds now becomes its own cluster. The burst is looked for over the last hour, so the split
holds after the last gasps age out of the 15-minute window. This came from the stress tests
(`eval/tests/test_stress.py`); it barely moves the one-fault numbers.

**5. Calibration.** The model has a temperature that softens its probabilities, fitted on the
calibration seeds to minimise the Brier score. It came out at 1.0, i.e. the counts were already
calibrated on the snapshots the model is scored on. Over every 30-second snapshot of the
held-out runs, "about 78% sure" was right 94% of the time and "over 90%" was right 100% of
the time. Final verdicts are a little under-confident in one place: the "about 78%" group (lone
meters, where meter fault and an undetected tamper look alike) was right 94% of the time,
because the model doesn't know how long the meter has been dark. We report this rather than
tune it away.

v1 and v2 are unchanged and still available (`SCORER=v1`, and `engine-v2` in the evaluation),
so every comparison is old engine against new on the same runs.

## Results

Development seeds (0-49, `eval/results/summary.md`) and held-out runs
(`eval/results/holdout.md`, with 95% bootstrap ranges) are summarised in `eval/README.md`.
