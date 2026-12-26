# Bangla Voice Clone Ready Maker

Turn any voice recording into one clean, clone-ready reference file for
Bangladeshi Bangla voice cloning — entirely in the browser. Your voice file
never leaves your device.

**Maintainer:** TARIF

## Why

Zero-shot voice clone models live or die by the reference clip. A noisy,
clipped, half-silent recording gives a bad clone no matter how good the model
is. This tool prepares the reference properly before you hand it to a model:

1. Finds the cleanest 3–10 second window in your recording.
2. Compresses long silences inside the clip.
3. Normalises loudness and smooths the edges.
4. Resamples to mono 24 kHz WAV.
5. Scores the result and explains, in easy Bangla, what was fixed.

You download **one zip**: `ready.wav` + `report.json` + `README.txt`.

## One mixed engine

This is not four separate tools. It is one pipeline that combines the best
reference-preparation rules from four open voice-clone projects into a single
engine that produces a single best file:

| Inspiration | Rule used here |
| --- | --- |
| [BanglaBox](https://huggingface.co/EMTIAZZ/banglabox-bangladeshi-bangla-tts) | Bangladeshi Bangla needs a clean, short (3–10s) reference |
| Maya | Emotion tags (`<happy>`, `<whisper>`, …) map to exaggeration / temperature |
| OmniVoice | Chunk, duration and silence handling |
| IndicF5 | Reference preprocessing, RMS normalising, smooth cross-fade edges |

All code here is an original implementation of those ideas. No model code or
weights are copied or bundled, and no model runs in this tool — it prepares
the reference that you then give to your clone model.

## Use it

Open `index.html` in any modern browser, or serve the folder:

```bash
npx serve .
# or
python3 -m http.server 8000
```

Then:

1. Tap **Voice file dao** and pick a wav/mp3/m4a/ogg recording.
2. Pick an emotion, or type a tag like `<happy> ami bhalo asi`.
   Unknown tags are removed, never spoken. The last known tag wins.
3. Listen to the ready voice, check the score.
4. Tap **Ready file download** and use `ready.wav` as your clone reference.
   `report.json` carries the score, emotion, exaggeration and temperature
   values for your model settings.

## What the score means

The 0–100 score rewards: 3–10 seconds of mostly-speech audio, healthy
loudness, no clipping, and a good signal-to-noise ratio. The report explains
every deduction in plain language, so you know whether to re-record.

## Privacy

No server, no upload, no tracking, no dependencies. Decoding, analysis and
the zip writer all run locally in your browser.

## Development

```bash
node --check app.js
node test/run-tests.js
```

`app.js` holds the pure audio/zip/tag functions (exported for Node tests
behind a guard) plus the browser UI wiring.

## Roadmap

- [ ] Live microphone recording with a Bangladeshi pronunciation test script
- [ ] Background-noise reduction before window selection
- [ ] Batch mode: many speakers, one ready zip each
- [ ] Optional transcript field saved into `report.json`
- [ ] GitHub Pages live demo

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
Especially welcome: real Bangladeshi recordings that score badly, so the
scoring can be tuned against reality.

## License

MIT © TARIF. See [LICENSE](LICENSE).
