# Evaluation charts (task 10)

For the demo video and the write-up. Engine v3 is blue; everything it is compared against is grey.

| Chart | Files | What it shows |
|---|---|---|
| Accuracy | [SVG](accuracy.svg), [PNG](accuracy.png) | How often each system's final verdict was right (held-out runs, layout 42, all faults, 95% ranges) |
| Cost per run | [SVG](cost-per-run.svg), [PNG](cost-per-run.png) | Wasted visits, delays and missed outages in dollars, same runs |
| Calibration | [SVG](calibration.svg), [PNG](calibration.png) | When engine v3 says "80% sure", how often it is right (all three held-out layouts) |
| Ablations | [SVG](ablations.svg), [PNG](ablations.png) | Engine v3 retrained with one clue left out (development runs) |

The results table is in [eval/results/holdout.md](../../../eval/results/holdout.md), and the
dashboard's Evaluation tab shows it for any layout and fault type.

The SVGs are drawn from the eval's CSV files by the same code as the Evaluation tab. To redraw them
after re-running the eval:

    npm run export-charts -w @4p/dashboard

The PNGs are the SVGs at 2x. The Evaluation tab's "Download PNG" button makes the same thing for
any filter.
