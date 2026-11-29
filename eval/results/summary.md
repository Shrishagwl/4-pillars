# Engine vs baselines (development seeds)

200 runs per system, same seeds for all.

| System | Accuracy | Macro F1 | Jaccard | Time to verdict | Never right | False dispatches / run | Cost / run | Saved vs B0 | API calls / run | Brier |
|---|---|---|---|---|---|---|---|---|---|---|
| engine-v1 | 83% | 0.83 | 0.95 | 150 s | 17% | 0.00 | $85 | $2,903 | 43.2 | 0.342 |
| engine-v2 | 96% | 0.97 | 0.95 | 180 s | 4% | 1.75 | $1,134 | $1,854 | 43.2 | 0.059 |
| engine-v3 | 98% | 0.98 | 0.98 | 180 s | 2% | 0.14 | $83 | $2,905 | 49.2 | 0.054 |
| B0 | 25% | 0.10 | 0.76 | 1115 s | 75% | 3.75 | $2,988 | $0 | 0.0 | 1.500 |
| B1 | 26% | 0.17 | 0.76 | 1097 s | 74% | 3.00 | $2,542 | $446 | 121.8 | 1.470 |

## Accuracy by fault type

| System | meter_fault | network | power | tamper |
|---|---|---|---|---|
| engine-v1 | 72% | 100% | 100% | 60% |
| engine-v2 | 96% | 98% | 100% | 92% |
| engine-v3 | 100% | 96% | 100% | 94% |
| B0 | 100% | 0% | 0% | 0% |
| B1 | 72% | 34% | 0% | 0% |
