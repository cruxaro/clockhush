# Clockhush

Clockhush compares WAV recordings captured on different clocks. It finds time shifts in shared audio, estimates relative drift, and shows which windows support the fit. Preview a correction against the reference and export an aligned WAV using the reference sample rate.

![Desktop workbench showing three WAV recordings, a drift slope, and a prepared correction preview](docs/desktop-clockhush.png)

[View the narrow layout](docs/narrow-clockhush.png).

## Run locally

Use Node.js 24 or newer. The workbench has no runtime package dependencies. For a new checkout, authenticate GitHub CLI with access to the private repository.

```sh
gh repo clone cruxaro/clockhush
cd clockhush
npm start
```

Open [127.0.0.1:8090](http://127.0.0.1:8090). Set `CLOCKHUSH_PORT` to use another loopback port. WAV files stay in the browser. The local service serves only the application assets.

## Measure and correct recordings

1. Open two to four WAV files with shared sound, or choose **Load demo** for one reference and two separately sampled synthetic recordings.
2. Choose a reference and a lag search range that covers the plausible offset. The same measurement compares every target to the chosen reference. Stereo files can use either channel for matching.
3. Inspect the lag curve and window decisions. A positive offset means the target event appears later on its own timeline. Positive drift means that target lag increases over reference time.
4. With a supported fit, prepare a four-second preview at a chosen reference time. The audio players let you compare the reference, target before correction, and corrected target.
5. Export the complete reference timeline or the current preview span as a new 16-bit PCM WAV. The export preserves the target’s channel count and uses the reference sample rate.

Regularly repeating sounds can match another passage outside the chosen search range. Use a plausible range and inspect distinct events when timing matters. Read the [format, method, and limits](docs/method.md) for the exact conventions and confidence checks.

## Verification

Run `npm test` to check WAV parsing, known signed offsets and drift, resampling and export geometry, rejection of silence and periodic signals, and rejection of a discontinuous clock fit after a dropout. The test signals are seeded and small.

Run `npm ci` and `npm run test:browser` with Chrome present to test the workbench at desktop and narrow widths. Run `npm pack` to package the app and `node package/server.js` after extracting it.

[MIT license](LICENSE)
