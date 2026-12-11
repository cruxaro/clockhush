import {MAX_EXPORT_VALUES} from './wav.js';

export const ANALYSIS_RATE = 2000;
const PHASES = 512;

function sinc(x) {
  return Math.abs(x) < 1e-10 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
}

function kernel(step) {
  const half = Math.ceil(16 * Math.max(1, step));
  const width = half * 2;
  const cutoff = Math.min(1, 1 / step) * 0.90;
  const table = new Float32Array(PHASES * width);
  for (let phase = 0; phase < PHASES; phase++) {
    for (let tap = 0; tap < width; tap++) {
      const distance = tap - half + 1 - phase / PHASES;
      const scale = Math.abs(distance) <= half ? 0.5 + 0.5 * Math.cos(Math.PI * distance / half) : 0;
      table[phase * width + tap] = cutoff * sinc(distance * cutoff) * scale;
    }
  }
  return {half, width, table};
}

function sampleAt(source, position, {half, width, table}) {
  // Timestamps outside the recording are padded. Near its edges normalize
  // the remaining taps so the gain does not fall solely from truncation.
  if (position < 0 || position > source.length - 1) return 0;
  const base = Math.floor(position);
  const phase = Math.min(PHASES - 1, Math.floor((position - base) * PHASES + 0.5));
  const start = base - half + 1;
  const from = Math.max(0, -start);
  const through = Math.min(width, source.length - start);
  let total = 0;
  let norm = 0;
  for (let tap = from; tap < through; tap++) {
    const weight = table[phase * width + tap];
    total += source[start + tap] * weight;
    norm += weight;
  }
  return Math.abs(norm) > 0.01 ? total / norm : 0;
}

export function analysisSignal(track, channel = 0) {
  const source = track.channels[channel];
  if (!source) throw new Error('Invalid analysis channel.');
  const block = Math.max(1, Math.floor(track.rate / (2 * ANALYSIS_RATE)));
  let coarse = source;
  if (block > 1) {
    coarse = new Float32Array(Math.floor(source.length / block));
    for (let index = 0; index < coarse.length; index++) {
      let total = 0;
      for (let offset = 0; offset < block; offset++) total += source[index * block + offset];
      coarse[index] = total / block;
    }
  }
  const step = track.rate / (block * ANALYSIS_RATE);
  const center = (block - 1) / (2 * block);
  const filter = kernel(step);
  const result = new Float32Array(Math.floor(track.duration * ANALYSIS_RATE));
  for (let index = 0; index < result.length; index++) result[index] = sampleAt(coarse, index * step - center, filter);
  return result;
}

export function correct(target, reference, fit, start = 0, length = reference.frames) {
  if (!fit || fit.status !== 'aligned' || !Number.isFinite(fit.offset) || !Number.isFinite(fit.slope) || Math.abs(fit.slope) > 0.005) {
    throw new Error('A reliable clock fit is required for correction.');
  }
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) || length < 1
    || start + length > reference.frames || length * target.channels.length > MAX_EXPORT_VALUES) {
    throw new Error('Corrected output exceeds the bounded reference span.');
  }
  const step = (1 + fit.slope) * target.rate / reference.rate;
  const filter = kernel(step);
  const offset = fit.offset * target.rate;
  const channels = target.channels.map((source) => {
    const values = new Float32Array(length);
    for (let index = 0; index < length; index++) values[index] = sampleAt(source, (start + index) * step + offset, filter);
    return values;
  });
  return {rate: reference.rate, frames: length, channels};
}
