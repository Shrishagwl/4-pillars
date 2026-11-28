| variant | system | accuracy | macro_f1 | false_dispatches_per_run | cost_per_run | api_calls_per_run | brier |
|---|---|---|---|---|---|---|---|
| today's API | engine-v1 | 83% | 0.83 | 0 | $85 | 43.20 | 0.34 |
| today's API | engine-v2 | 96% | 0.97 | 1.75 | $1,134 | 43.20 | 0.06 |
| today's API | B0 | 25% | 0.10 | 3.75 | $2,988 | 0 | 1.50 |
| + outage shapes | engine-v1 | 90% | 0.90 | 0 | $82 | 43.20 | 0.21 |
| + outage shapes | engine-v2 | 96% | 0.97 | 1.71 | $1,105 | 43.20 | 0.06 |
| + outage shapes | B0 | 25% | 0.10 | 3.75 | $2,988 | 0 | 1.50 |
| + restore event | engine-v1 | 82% | 0.82 | 0 | $96 | 32.66 | 0.35 |
| + restore event | engine-v2 | 96% | 0.96 | 1.75 | $1,142 | 32.66 | 0.08 |
| + restore event | B0 | 25% | 0.10 | 2.70 | $2,309 | 0 | 1.50 |
| + both | engine-v1 | 90% | 0.89 | 0 | $95 | 32.66 | 0.22 |
| + both | engine-v2 | 96% | 0.96 | 1.71 | $1,111 | 32.66 | 0.08 |
| + both | B0 | 25% | 0.10 | 2.70 | $2,309 | 0 | 1.50 |
