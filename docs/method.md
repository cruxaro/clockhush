# WAV format, measurement, and correction

Clockhush compares recordings that contain substantially the same sound. The reference supplies the timeline and the export sample rate. It does not establish an absolute clock frequency.

## Inputs and privacy

The workbench accepts one- or two-channel little-endian RIFF/WAVE at 8 through 96 kHz. Supported encodings are integer PCM 8, 16, 24 or 32-bit and IEEE float32, including these extensible WAVE subtypes. Supported files contain a format chunk and one complete data chunk. Compressed formats, RF64 and big-endian variants require conversion before import.

Each file is limited to 18 MiB, six million sample values, or 150 seconds, whichever comes first. The workbench accepts up to four files totaling 32 MiB. Its worker decodes only the reference and the current target during comparisons. Analysis channels can be chosen separately on stereo inputs. The exported target retains its channels and original polarity.

The interface reads files with browser file APIs. The server has no upload endpoints, and the app makes no outside requests. Waveform summaries and loaded file references last for the page session. A cancellable browser worker has a ten-second inspection, 20-second analysis, 14-second preview, and 30-second export budget. Cancelling or timing out discards the active job dynamically. It does not modify original files.

## Lag and confidence

The fitted mapping is

```text
target_time = offset + (1 + drift_ppm / 1,000,000) × reference_time
```

Positive offset means a shared event arrives later in the target timebase at reference zero. Positive ppm means increasing lag across reference time. The ratio depends on nominal WAV sample rates and any timing effects in the recordings. A constant microphone path delay is indistinguishable from a constant recorder offset. Moving microphones, changing environmental delays, inserted or dropped samples, edits, and clock changes can violate one affine mapping.

For alignment, the selected channels are converted to a 2 kHz analysis grid. Block averaging first reduces very high input rates. A windowed-sinc low-pass interpolation then samples the grid at the common rate. Capture and decimation bandwidth limit the usable shared signal. Normalized correlation uses windows of 1,536 samples, about 0.768 seconds. The search covers the selected symmetric lag bound, from ±0.1 to ±5 seconds. A zero-padded FFT supplies dot products, and prefix sums remove candidate mean and normalize by its energy. Score uses the absolute Pearson correlation, so an inverted recording can still align.

A window can be too quiet, outside the available overlap, weak, ambiguous, or at the edge of the search. The strongest peak must stand apart from other peaks outside a narrow lobe. A local parabolic interpolation estimates sub-grid lag. Silence and periodic signals often provide no unique match. Repetitions outside the chosen lag range can still alias even when the scores inside it look strong.

A median pairwise slope supplies a preliminary robust fit. The final weighted line uses consistent windows, requiring at least four usable windows spanning at least four seconds. Residuals and a timing-range check bound the fit. Isolated inconsistent matches can be dropped. Consecutive high-quality matches that suggest a competing timing regime cause the entire correction to be refused. The UI reports those uncertain regions. A short recording may show a tentative lag without enabling correction.

Confidence labels, peak scores, and residuals are heuristic diagnostics. Similarity and fit residuals do not establish a statistical probability or verify timing where shared events are absent. Inspect the plotted windows and listen to the preview before relying on a correction.

## Correction and export

For each output frame at reference time, Clockhush samples the original target at the mapped target time. This removes positive lag and compensates for its time-dependent change. Separate from the analysis decimation, export uses a phase-table windowed-sinc interpolator. Its kernel widens and lowers its cutoff when the mapping reduces the sample rate, which attenuates frequencies above the output Nyquist limit. The finite kernel has a transition band and may attenuate near-Nyquist detail.

The full export starts at reference zero and has the reference frame count, with silence where target time lies outside the original recording. A preview-span export starts at the displayed reference time and contains at most four seconds. Its first output sample corresponds to that selected time. If a full export would exceed six million output sample values, use the preview-span export. Output stays within the same sample and size bounds as import.

Exports are fresh 16-bit PCM WAV files at the reference sample rate. The target’s channels are retained, and metadata from the input file is omitted. Export may quantize higher bit-depth input. Values outside full scale are clipped and counted in the completion message. Original files remain untouched.

## References

- [Microsoft WAVEFORMATEX field definitions](https://learn.microsoft.com/windows/win32/api/mmreg/ns-mmreg-waveformatex)
- [McGill WAVE file specification notes](https://mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/WAVE.html)
- [J. P. Lewis, Fast Normalized Cross-Correlation](https://www.ncorr.com/download/publications/lewisfast.pdf)
- [Gburrek and colleagues, synchronization of wireless acoustic sensor networks](https://ris.uni-paderborn.de/download/33807/48990/gburrek_icassp22.pdf)
- [Julius O. Smith, Digital Audio Resampling Home Page](https://ccrma.stanford.edu/~jos/resample/)
