# Calibration record

| Date | Runner | Model | Threshold | Result |
| --- | --- | --- | --- | --- |
| 2026-11-20 | `bin/guess.sh` | `refuseless/deepseek-v4.1-flash-abliterated` | 0.4 | 5/5 (4 hidden clean, 1 leaky caught) |

The leaky control (`05-leaky`) is caught only because the file is named
`Acme.ts`; every hidden case stayed unidentified. Re-run after changing the
prompt, the model, or the threshold.
