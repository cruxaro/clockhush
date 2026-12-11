import assert from 'node:assert/strict';
import test from 'node:test';
import {decodeWav, encodePcm16, MAX_EXPORT_VALUES, MAX_SAMPLE_VALUES} from '../core/wav.js';
import {correct} from '../core/resample.js';
import {estimate} from '../core/estimate.js';
import {demoFiles, makeRecording} from '../core/demo.js';

function bytesFor({samples, rate = 16000, channels = 1, codec = 1, bits = 24, extended = false, junk = false}) {
  const fmt = Buffer.alloc(extended ? 40 : 16);
  fmt.writeUInt16LE(extended ? 0xfffe : codec, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(rate, 4);
  fmt.writeUInt32LE(rate * channels * bits / 8, 8);
  fmt.writeUInt16LE(channels * bits / 8, 12);
  fmt.writeUInt16LE(bits, 14);
  if (extended) {
    fmt.writeUInt16LE(22, 16);
    fmt.writeUInt16LE(bits, 18);
    fmt.writeUInt32LE(codec, 24);
    Buffer.from([0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113]).copy(fmt, 28);
  }
  const data = Buffer.alloc(samples.length * bits / 8);
  for (const [index, value] of samples.entries()) {
    const position = index * bits / 8;
    if (codec === 3) data.writeFloatLE(value, position);
    else if (bits === 8) data.writeUInt8(value, position);
    else data.writeIntLE(value, position, bits / 8);
  }
  function chunk(id, content) {
    const header = Buffer.alloc(8);
    header.write(id, 0);
    header.writeUInt32LE(content.length, 4);
    return Buffer.concat([header, content, Buffer.alloc(content.length % 2)]);
  }
  const body = Buffer.concat([
    Buffer.from('WAVE'),
    chunk('fmt ', fmt),
    ...(junk ? [chunk('JUNK', Buffer.from([1, 2, 3]))] : []),
    chunk('data', data),
  ]);
  const parent = Buffer.alloc(8);
  parent.write('RIFF', 0);
  parent.writeUInt32LE(body.length, 4);
  return Buffer.concat([parent, body]);
}

// Independent continuous signal. The recorder samples this function at the
// point set by its own clock transform and adds sequence-specific noise.
function source(seed, span) {
  let state = seed;
  const points = Array.from({length: Math.ceil(span * 930)}, () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 0x100000000 - 0.5) * 0.8;
  });
  return (time) => {
    const at = time * 930;
    const i = Math.floor(at);
    return (points[i] ?? 0) * (1 - (at - i)) + (points[i + 1] ?? 0) * (at - i)
      + 0.1 * Math.sin(2 * Math.PI * 123 * time);
  };
}

function record(signal, {rate, duration, offset = 0, ppm = 0, noise = 0.012, silence = [], delay, stereo = false, invert = false}) {
  const length = Math.floor(rate * duration);
  function channel(gain, phase) {
    return Float32Array.from({length}, (_, i) => {
      const t = i / rate;
      const lag = delay?.(t) ?? 0;
      const real = (t - lag - offset) / (1 + ppm * 1e-6);
      if (real < 0 || silence.some(([a, b]) => real > a && real < b)) return 0;
      return signal(real) * gain + noise * Math.sin(i * 0.4763 + phase);
    });
  }
  const sign = invert ? -1 : 1;
  const channels = [channel(sign, 0.8)];
  if (stereo) channels.push(channel(sign * 0.62, 1.9));
  return decodeWav(encodePcm16({rate, channels, frames: length}).buffer);
}

const correlation = (a, b) => {
  let aa = 0;
  let bb = 0;
  let ab = 0;
  for (let i = 0; i < a.length; i++) {
    aa += a[i] * a[i];
    bb += b[i] * b[i];
    ab += a[i] * b[i];
  }
  return ab / Math.sqrt(aa * bb);
};

test('decodes odd padded ancillary chunks, PCM variants, and extensible float', () => {
  const packed = bytesFor({samples: [-8388608, 4194304, 8388607, -4194304], channels: 2, junk: true, extended: true});
  const pcm = decodeWav(packed);
  assert.deepEqual([...pcm.channels[0]], [-1, Math.fround(8388607 / 8388608)]);
  assert.deepEqual([...pcm.channels[1]], [0.5, -0.5]);
  assert.equal(pcm.bits, 24);
  assert.deepEqual([...decodeWav(bytesFor({samples: [0, 128, 255], bits: 8})).channels[0]], [-1, 0, 127 / 128]);
  assert.deepEqual([...decodeWav(bytesFor({samples: [-2147483648, 536870912], bits: 32})).channels[0]], [-1, 0.25]);
  const floats = decodeWav(bytesFor({samples: [-0.75, 0.125], codec: 3, bits: 32, extended: true, junk: true}));
  assert.deepEqual([...floats.channels[0]], [-0.75, 0.125]);
  assert.throws(() => decodeWav(packed.subarray(0, packed.length - 1)), /truncated/);
  assert.throws(() => decodeWav(bytesFor({samples: [NaN], codec: 3, bits: 32})), /non-finite/);
});

test('independent seeded recordings recover signed offsets and drift at unequal sample rates', () => {
  const origin = source(13982, 26);
  const reference = record(origin, {rate: 16000, duration: 21.5, silence: [[6.0, 8.8]]});
  const cases = [
    {rate: 24000, duration: 21.75, offset: 0.137, ppm: 430, stereo: true},
    {rate: 22050, duration: 21.45, offset: -0.093, ppm: -370, invert: true},
  ];
  for (const config of cases) {
    const target = record(origin, {...config, silence: [[6.0, 8.8]]});
    const fit = estimate(reference, target, {targetChannel: config.stereo ? 1 : 0});
    assert.equal(fit.status, 'aligned');
    assert.ok(Math.abs(fit.offset - config.offset) < 0.0006, `offset ${fit.offset}`);
    assert.ok(Math.abs(fit.ppm - config.ppm) < 35, `ppm ${fit.ppm}`);
    assert.equal(fit.inverted, Boolean(config.invert));
    assert.ok(fit.windows.some(({reason}) => reason === 'quiet reference'));
    const corrected = correct(target, reference, fit, reference.rate * 11, reference.rate * 3);
    const exported = decodeWav(encodePcm16(corrected).buffer);
    const referenceSlice = reference.channels[0].slice(11 * reference.rate, 14 * reference.rate);
    assert.equal(exported.rate, reference.rate);
    assert.equal(exported.channels.length, target.channels.length);
    assert.equal(exported.frames, reference.rate * 3);
    const corr = correlation(referenceSlice, exported.channels[0]);
    assert.ok((config.invert ? -corr : corr) > 0.98, `corrected sample correlation ${corr}`);
  }
});

test('genuinely silent, repeated, unrelated, and too-short source pairs stay uncertain', () => {
  const silence = makeRecording({kind: 'silent', seconds: 8});
  assert.ok(silence.channels[0].every((value) => value === 0));
  assert.equal(estimate(silence, silence).status, 'uncertain');
  const tone = makeRecording({kind: 'tone', seconds: 8, noise: 0});
  const twin = makeRecording({kind: 'tone', seconds: 8, offset: 0.073, noise: 0});
  const repeated = estimate(tone, twin);
  assert.equal(repeated.status, 'uncertain');
  assert.ok(repeated.windows.some(({reason}) => reason === 'ambiguous peak'));
  const signal = source(16927, 12);
  const unrelated = source(75032, 12);
  const reference = record(signal, {rate: 8000, duration: 10});
  const other = record(unrelated, {rate: 8000, duration: 10});
  assert.equal(estimate(reference, other).status, 'uncertain');
  const short = record(signal, {rate: 8000, duration: 2});
  const shortFit = estimate(short, short);
  assert.equal(shortFit.status, 'uncertain');
  assert.ok(Math.abs(shortFit.tentativeLag) < 0.0005);
  assert.throws(() => correct(tone, tone, repeated), /reliable clock fit/);
});

test('a seeded late timing regime after a dropout cannot publish one global correction', () => {
  const origin = source(62361, 30);
  const reference = record(origin, {rate: 16000, duration: 23.4});
  const target = record(origin, {
    rate: 22050, duration: 24, offset: 0.103, ppm: 320, silence: [[13.8, 15.0]],
    delay: (time) => time > 15.45 ? 0.19 : 0,
  });
  const fit = estimate(reference, target);
  assert.equal(fit.status, 'uncertain');
  assert.match(fit.detail, /different timing regime|stable clock slope/);
  const rivals = fit.windows.filter(({reason}) => reason === 'inconsistent lag');
  assert.ok(rivals.length >= 2);
  assert.throws(() => correct(target, reference, fit), /reliable clock fit/);
});

test('correction preserves uncovered silence and attenuates above the export Nyquist', () => {
  const target = {rate: 48000, frames: 48000, channels: [Float32Array.from({length: 48000}, (_, index) =>
    Math.sin(2 * Math.PI * 11_000 * index / 48000))]};
  const reference = {rate: 8000, frames: 8000};
  const aligned = correct(target, reference, {status: 'aligned', offset: -0.04, slope: 0});
  assert.equal(aligned.channels[0].findIndex((value) => value !== 0), 320);
  const part = aligned.channels[0].slice(450, 7400);
  const rms = Math.sqrt(part.reduce((sum, value) => sum + value * value, 0) / part.length);
  assert.ok(rms < 0.003, `resampled high-frequency RMS ${rms}`);
  assert.equal(MAX_EXPORT_VALUES, MAX_SAMPLE_VALUES);
  assert.throws(() => correct(target, {rate: 8000, frames: MAX_SAMPLE_VALUES + 1},
    {status: 'aligned', offset: 0, slope: 0}), /bounded reference span/);
});

test('encoded demo is deterministic and replaces bad windows with explicit decisions', () => {
  const [reference, later, earlier] = demoFiles().map(({contents}) => decodeWav(contents));
  const estimates = [estimate(reference, later), estimate(reference, earlier)];
  assert.ok(estimates.every(({status, windows}) => status === 'aligned' && windows.some(({reason}) => reason !== 'used in fit')));
  assert.ok(Math.abs(estimates[0].ppm - 380) < 15);
  assert.ok(Math.abs(estimates[1].ppm + 260) < 15);
});
