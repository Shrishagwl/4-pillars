"""Make training examples for the v2 model from simulated runs, and train it.

One example = the clues of the real fault's cluster at one moment + the real cause.
We take several moments per run (early, middle, late) because the engine has to score a
cluster while it is still growing, not only once everything has arrived.

Which seeds are for what (never mix them):
  2000-2199  training: the counts in the model (2000-2099 also picked the hold time)
  2200-2299  calibration: the model's temperature
  0-999      development: what we look at while improving the engine
  1000-1199  held out: only for the final check, on layout 42 and two layouts (9001, 31337)
             that nothing else ever runs. Never train or tune on them.
"""

from collections.abc import Collection, Iterable, Sequence
from datetime import timedelta
from functools import lru_cache

from engine.bayes import NaiveBayes
from engine.clues import Clues, compute_clues
from engine.clustering import cluster_silent_meters
from engine.contracts import Cause
from engine.logreg import LogisticRegression

from .runner import cached_run
from .sim import KINDS, SimSettings
from .systems import EngineSystem

TRAIN_SEEDS = range(2000, 2200)
CALIBRATION_SEEDS = range(2200, 2300)
HOLDOUT_SEEDS = range(1000, 1200)
HOLDOUT_LAYOUTS = (9001, 31337)
# Seconds after the fault at which we take an example.
SNAPSHOTS_S = (60, 180, 300, 480, 780, 1200, 1800)


@lru_cache(maxsize=32)
def training_examples(
    settings: SimSettings = SimSettings(),  # noqa: B008  (frozen, safe as a default)
    seeds: Iterable[int] = TRAIN_SEEDS,
    kinds: Sequence[str] = KINDS,
    outage_shapes: bool = False,
    restore_events: bool = False,
    location_restores: bool = False,
) -> tuple[tuple[Clues, Cause], ...]:
    held_out = set(seeds) & set(HOLDOUT_SEEDS)
    if held_out or settings.twin_seed in HOLDOUT_LAYOUTS:
        raise ValueError("refusing to train on the held-out seeds or layouts")
    # Borrow the engine system's view of the world so training sees what scoring will see.
    view = EngineSystem(
        outage_shapes=outage_shapes,
        restore_events=restore_events,
        location_restores=location_restores,
    )
    examples = []
    for kind in kinds:
        for seed in seeds:
            run = cached_run(kind, seed, settings)
            topology = run.grid.topology
            for seconds in SNAPSHOTS_S:
                now = min(run.fault_at + timedelta(seconds=seconds), run.end)
                signals = view.signals(run, now)
                clusters = cluster_silent_meters(
                    run.events_until(now), topology, now, restored=signals.restored
                )

                def overlap(cluster, truth=run.truth_meter_ids) -> int:
                    return sum(1 for m in cluster.members if m.meter.meter_id in truth)

                main = max(clusters, key=overlap, default=None)
                if main is None or overlap(main) == 0:
                    continue  # nothing of the fault has shown up yet
                clues = compute_clues(
                    main,
                    topology,
                    signals.outage_suburbs,
                    outage_msisdns=signals.outage_msisdns,
                    moved_msisdns=signals.moved_msisdns,
                )
                examples.append((clues, run.truth))
    return tuple(examples)


def train_v2(
    settings: SimSettings | None = None,
    drop: Collection[str] = (),
    outage_shapes: bool = False,
    restore_events: bool = False,
) -> NaiveBayes:
    examples = training_examples(
        settings or SimSettings(), outage_shapes=outage_shapes, restore_events=restore_events
    )
    return NaiveBayes.fit(examples, drop=drop)


def v2_system(
    model: NaiveBayes,
    name: str = "engine-v2",
    outage_shapes: bool = False,
    restore_events: bool = False,
) -> EngineSystem:
    return EngineSystem(
        name=name, scorer=model.score, outage_shapes=outage_shapes, restore_events=restore_events
    )


def train_v3(settings: SimSettings | None = None, drop: Collection[str] = ()) -> NaiveBayes:
    """v3's model: the same naive Bayes, trained on what v3 sees (Location Verification takes
    SIMs that came back out of the clusters), then calibrated on separate seeds."""
    settings = settings or SimSettings()
    counted = NaiveBayes.fit(training_examples(settings, location_restores=True), drop=drop)
    calibration = training_examples(settings, seeds=CALIBRATION_SEEDS, location_restores=True)
    return counted.fit_temperature(calibration)


def v3_system(model: NaiveBayes, name: str = "engine-v3", **overrides) -> EngineSystem:
    """v3 = the v3 model + Location Verification restores + holding visits to lone meters."""
    from engine.decision import DEFAULT_HOLD_S
    from engine.tracker import DEFAULT_LINGER

    options = {
        "location_restores": True,
        "hold_s": DEFAULT_HOLD_S,
        "linger_s": DEFAULT_LINGER.total_seconds(),
        "split_bursts": True,
        **overrides,
    }
    return EngineSystem(name=name, scorer=model.score, **options)


def train_v4(settings: SimSettings | None = None, drop: Collection[str] = ()) -> LogisticRegression:
    """v4's model: logistic regression on the same examples v3 learns from (what v3 sees), with
    the L2 strength picked on the calibration seeds instead of a temperature."""
    settings = settings or SimSettings()
    examples = training_examples(settings, location_restores=True)
    calibration = training_examples(settings, seeds=CALIBRATION_SEEDS, location_restores=True)
    return LogisticRegression.fit_l2(examples, calibration, drop=drop)


def v4_system(model: LogisticRegression, name: str = "engine-v4", **overrides) -> EngineSystem:
    """v4 = v3 with the logistic regression model in place of naive Bayes."""
    return v3_system(model, name=name, **overrides)
