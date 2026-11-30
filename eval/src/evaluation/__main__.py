"""Offline evaluation of the engine.

uv run pillars-eval run          --seeds 50 --out results/   (development seeds 0-49)
uv run pillars-eval ablations    --seeds 50 --out results/
uv run pillars-eval sensitivity  --seeds 20 --out results/
uv run pillars-eval holdout                 --out results/   (the final check, run once)
uv run pillars-eval live                    --out results/   (needs `docker compose up`)
uv run pillars-eval models       --seeds 50 --out results/   (v3 vs v4, clean vs messy runs)
"""

import argparse
import time
from pathlib import Path

from .experiments import ablations, api_improvements, markdown_table, sensitivity, write_rows
from .final import holdout, holdout_markdown, reliability
from .live import compare as live_compare
from .live import markdown as live_markdown
from .metrics import results_table
from .models import compare as compare_models
from .runner import run_batch, write_results
from .sim import SimSettings
from .systems import B0, B1, EngineSystem
from .training import (
    train_v2,
    train_v3,
    train_v4,
    training_examples,
    v2_system,
    v3_system,
)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="pillars-eval",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    sub = parser.add_subparsers(dest="command", required=True)

    run = sub.add_parser("run", help="engine v1, v2 and v3 against the baselines")
    run.add_argument(
        "--update-engine-model",
        action="store_true",
        help="also save v3 as the model the engine service ships with",
    )
    run.add_argument("--seeds", type=int, default=50, help="runs per fault type")
    run.add_argument("--out", type=Path, default=Path("results"))

    abl = sub.add_parser("ablations", help="remove one clue at a time; try the proposed API")
    abl.add_argument("--seeds", type=int, default=50, help="runs per fault type")
    abl.add_argument("--out", type=Path, default=Path("results"))

    sens = sub.add_parser("sensitivity", help="change one twin setting at a time")
    sens.add_argument("--seeds", type=int, default=20, help="runs per fault type and setting")
    sens.add_argument("--out", type=Path, default=Path("results"))

    hold = sub.add_parser("holdout", help="the final check on held-out seeds and layouts")
    hold.add_argument("--seeds", type=int, default=0, help="unused; the held-out set is fixed")
    hold.add_argument("--out", type=Path, default=Path("results"))

    models = sub.add_parser("models", help="v3 vs v4, trained and tested on clean and messy runs")
    models.add_argument(
        "--update-engine-model",
        action="store_true",
        help="also save v4 (trained on messy runs) as the engine's models/v4.json",
    )
    models.add_argument("--seeds", type=int, default=50, help="runs per fault type")
    models.add_argument("--out", type=Path, default=Path("results"))

    live = sub.add_parser("live", help="same scenarios through the services and the library")
    live.add_argument("--seeds", type=int, default=1, help="seeds per case")
    live.add_argument("--out", type=Path, default=Path("results"))
    live.add_argument("--twin", default="http://localhost:8085")
    live.add_argument("--engine", default="http://localhost:8084")
    return parser


# The engine service loads its model from here (engine.main.BUNDLED_MODEL).
ENGINE_MODEL = Path(__file__).parents[3] / "services" / "engine" / "src" / "engine" / "models"


def command_run(seeds: int, out: Path, update_engine_model: bool = False) -> None:
    v2, v3 = train_v2(), train_v3()
    out.mkdir(parents=True, exist_ok=True)
    v2.save(out / "model-v2.json")
    v3.save(out / "model-v3.json")
    if update_engine_model:
        v3.save(ENGINE_MODEL / "v3.json")
    print(f"Trained v2 and v3 on {len(training_examples())} examples from separate seeds")

    systems = [EngineSystem(), v2_system(v2), v3_system(v3), B0, B1]
    outcomes = run_batch(systems, seeds=range(seeds))
    summaries = write_results(out, outcomes, title="Engine vs baselines (development seeds)")
    print(results_table(summaries))
    print(f"\nSaved runs.csv, summary.json, summary.md and the models in {out}/")


def command_holdout(_seeds: int, out: Path) -> None:
    """Every number here is from runs nothing was trained or tuned on."""
    v2, v3 = train_v2(), train_v3()
    systems = [EngineSystem(), v2_system(v2), v3_system(v3), B0, B1]
    rows, outcomes = holdout(systems)
    write_rows(out / "holdout.csv", rows)
    v3_outcomes = [o for o in outcomes if o.system == "engine-v3"]
    calibration = reliability(v3_outcomes)
    write_rows(out / "holdout_reliability.csv", calibration)
    (out / "holdout.md").write_text(
        holdout_markdown(rows)
        + "\n\n## Engine v3 reliability (final verdicts)\n\n"
        + markdown_table(calibration)
        + "\n",
        encoding="utf-8",
        newline="\n",
    )
    print(holdout_markdown(rows))
    print(f"\nSaved holdout.csv, holdout_reliability.csv and holdout.md in {out}/")


def command_ablations(seeds: int, out: Path) -> None:
    for name, rows in (
        ("ablations", ablations(range(seeds))),
        ("api_improvements", api_improvements(range(seeds))),
    ):
        write_rows(out / f"{name}.csv", rows)
        (out / f"{name}.md").write_text(markdown_table(rows) + "\n", encoding="utf-8", newline="\n")
        print(f"\n{name}\n{markdown_table(rows)}")
    print(f"\nSaved ablations and api_improvements (.csv and .md) in {out}/")


def command_sensitivity(seeds: int, out: Path) -> None:
    rows = sensitivity(range(seeds))
    write_rows(out / "sensitivity.csv", rows)
    (out / "sensitivity.md").write_text(markdown_table(rows) + "\n", encoding="utf-8", newline="\n")
    print(markdown_table(rows))
    print(f"\nSaved sensitivity.csv and sensitivity.md in {out}/")


def command_models(seeds: int, out: Path, update_engine_model: bool = False) -> None:
    rows = compare_models(range(seeds))
    out.mkdir(parents=True, exist_ok=True)
    v4 = train_v4(SimSettings(messy=True))
    v4.save(out / "model-v4.json")
    if update_engine_model:
        v4.save(ENGINE_MODEL / "v4.json")
    write_rows(out / "models.csv", rows)
    (out / "models.md").write_text(markdown_table(rows) + "\n", encoding="utf-8", newline="\n")
    print(markdown_table(rows))
    print(f"\nSaved models.csv and models.md in {out}/")


def command_live(seeds: int, out: Path, twin: str, engine: str) -> None:
    rows = [r for seed in range(1, seeds + 1) for r in live_compare(twin, engine, seed)]
    table = live_markdown(rows)
    out.mkdir(parents=True, exist_ok=True)
    (out / "live_vs_library.md").write_text(table + "\n", encoding="utf-8", newline="\n")
    print(table)


def main(argv: list[str] | None = None) -> None:
    args = build_parser().parse_args(argv)
    started = time.perf_counter()
    if args.command == "live":
        command_live(args.seeds, args.out, args.twin, args.engine)
        print(f"\nDone in {time.perf_counter() - started:.0f} s")
        return
    commands = {
        "run": command_run,
        "ablations": command_ablations,
        "sensitivity": command_sensitivity,
        "holdout": command_holdout,
        "models": command_models,
    }
    if args.command in ("run", "models"):
        commands[args.command](args.seeds, args.out, args.update_engine_model)
    else:
        commands[args.command](args.seeds, args.out)
    print(f"Done in {time.perf_counter() - started:.1f} s")


if __name__ == "__main__":
    main()
