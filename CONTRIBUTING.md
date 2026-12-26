# Contributing

Thanks for helping make Bangladeshi Bangla voice cloning easier.

## Good first contributions

- A recording that scores badly but clones well (or the reverse) — open an
  issue with the score, the report, and what happened. Do not upload anyone
  else's voice without their permission.
- Better Bangla wording for the score reasons.
- Browser bugs: file formats that fail to decode, mobile layout problems.

## Rules

- Keep it dependency-free and browser-only. The voice file must never leave
  the device.
- One mixed engine: improve the single pipeline, do not add per-model
  separate outputs.
- Original code only. Ideas from other open projects are welcome with credit
  in the README; copied code or model weights are not.
- Run the tests before opening a pull request:

```bash
node --check app.js
node test/run-tests.js
```

## Pull requests

Small, focused changes are easiest to review. Explain what changed, why, and
how you tested it (browser + a real voice file if you touched audio code).
