| model | tested on | accuracy | brier | calibration | said 99%+ | cost / run | false dispatches / run |
|---|---|---|---|---|---|---|---|
| v3 NB, trained clean | clean | 99% | 0.03 | 0.05 | 0.64 | 46 | 0.07 |
| v4 LR, trained clean | clean | 99% | 0.04 | 0.05 | 0.74 | 46 | 0.07 |
| v3 NB, trained messy | clean | 99% | 0.05 | 0.09 | 0.50 | 176 | 0.18 |
| v4 LR, trained messy | clean | 99% | 0.04 | 0.07 | 0.60 | 46 | 0.07 |
| v3 NB, trained clean | messy | 84% | 0.26 | 0.07 | 0.55 | 578 | 0.73 |
| v4 LR, trained clean | messy | 86% | 0.25 | 0.09 | 0.56 | 578 | 0.73 |
| v3 NB, trained messy | messy | 89% | 0.17 | 0.02 | 0.56 | 504 | 0.74 |
| v4 LR, trained messy | messy | 90% | 0.16 | 0.01 | 0.62 | 461 | 0.73 |
| v3 NB, trained clean | messy + look-alikes | 77% | 0.39 | 0.14 | 0.50 | 653 | 0.78 |
| v4 LR, trained clean | messy + look-alikes | 79% | 0.36 | 0.14 | 0.49 | 599 | 0.75 |
| v3 NB, trained messy | messy + look-alikes | 75% | 0.42 | 0.14 | 0.42 | 634 | 0.87 |
| v4 LR, trained messy | messy + look-alikes | 69% | 0.48 | 0.17 | 0.50 | 681 | 0.93 |
