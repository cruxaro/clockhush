import {ANALYSIS_RATE, analysisSignal} from './resample.js';

const WINDOW = 1536;
const QUIET = 0.001;
const MIN_PEAK = 0.54;
const MIN_GAP = 0.065;
const MAX_PPM = 5000;

function fft(real, imag, reverse = false) {
  const length = real.length;
  for (let i = 1, j = 0; i < length; i++) {
    let bit = length >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }
  for (let size = 2; size <= length; size *= 2) {
    const half = size / 2;
    const angle = (reverse ? 1 : -1) * 2 * Math.PI / size;
    const stepReal = Math.cos(angle);
    const stepImag = Math.sin(angle);
    for (let start = 0; start < length; start += size) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < half; k++) {
        const low = start + k;
        const high = low + half;
        const vr = real[high] * wr - imag[high] * wi;
        const vi = real[high] * wi + imag[high] * wr;
        real[high] = real[low] - vr;
        imag[high] = imag[low] - vi;
        real[low] += vr;
        imag[low] += vi;
        const nextReal = wr * stepReal - wi * stepImag;
        wi = wr * stepImag + wi * stepReal;
        wr = nextReal;
      }
    }
  }
  if (reverse) for (let i = 0; i < length; i++) real[i] /= length;
}

function prefix(signal) {
  const sum = new Float64Array(signal.length + 1);
  const square = new Float64Array(signal.length + 1);
  for (let i = 0; i < signal.length; i++) {
    sum[i + 1] = sum[i] + signal[i];
    square[i + 1] = square[i] + signal[i] * signal[i];
  }
  return {sum, square};
}

function variance({sum, square}, start, length) {
  const end = start + length;
  const total = sum[end] - sum[start];
  return Math.max(0, square[end] - square[start] - total * total / length);
}

function correlate(reference, target, sums, start, radius) {
  const center = (start + (WINDOW - 1) / 2) / ANALYSIS_RATE;
  const first = Math.max(0, start - radius);
  const last = Math.min(target.length - WINDOW, start + radius);
  if (last - first <= 12) return {time: center, reason: 'outside recording'};
  const end = last + WINDOW;
  let mean = 0;
  for (let i = 0; i < WINDOW; i++) mean += reference[start + i];
  mean /= WINDOW;
  let energy = 0;
  for (let i = 0; i < WINDOW; i++) energy += (reference[start + i] - mean) ** 2;
  const floor = QUIET * QUIET * WINDOW;
  if (energy < floor) return {time: center, reason: 'quiet reference'};
  let size = 1;
  while (size < end - first + WINDOW - 1) size *= 2;
  const rr = new Float64Array(size);
  const ri = new Float64Array(size);
  const tr = new Float64Array(size);
  const ti = new Float64Array(size);
  for (let i = 0; i < WINDOW; i++) rr[WINDOW - 1 - i] = reference[start + i] - mean;
  tr.set(target.subarray(first, end));
  fft(rr, ri);
  fft(tr, ti);
  for (let i = 0; i < size; i++) {
    const product = rr[i] * tr[i] - ri[i] * ti[i];
    ri[i] = rr[i] * ti[i] + ri[i] * tr[i];
    rr[i] = product;
  }
  fft(rr, ri, true);
  const scores = new Float64Array(last - first + 1);
  let strongest = -1;
  let best = -1;
  let largestTargetEnergy = 0;
  for (let i = 0; i < scores.length; i++) {
    const targetEnergy = variance(sums, first + i, WINDOW);
    largestTargetEnergy = Math.max(largestTargetEnergy, targetEnergy);
    if (targetEnergy < floor) continue;
    const score = rr[i + WINDOW - 1] / Math.sqrt(energy * targetEnergy);
    scores[i] = Math.max(-1, Math.min(1, score));
    if (Math.abs(scores[i]) > strongest) {
      strongest = Math.abs(scores[i]);
      best = i;
    }
  }
  if (largestTargetEnergy < floor) return {time: center, reason: 'quiet target'};
  if (best < 0) return {time: center, reason: 'weak match'};
  const polarity = scores[best] < 0 ? -1 : 1;
  const middle = Math.abs(scores[best]);
  const left = Math.abs(scores[best - 1] ?? 0);
  const right = Math.abs(scores[best + 1] ?? 0);
  const delta = left + right - 2 * middle;
  const fractional = best > 0 && best < scores.length - 1 && delta < -1e-9 ?
    Math.max(-0.5, Math.min(0.5, 0.5 * (left - right) / delta)) : 0;
  let alternative = 0;
  const guard = Math.ceil(0.006 * ANALYSIS_RATE);
  for (let i = 0; i < scores.length; i++) {
    if (Math.abs(i - best) > guard) alternative = Math.max(alternative, Math.abs(scores[i]));
  }
  const gap = strongest - alternative;
  const lag = (first + best + fractional - start) / ANALYSIS_RATE;
  const sample = {time: center, lag, score: strongest, gap, polarity};
  if (strongest < MIN_PEAK) return {...sample, reason: 'weak match'};
  if (gap < MIN_GAP) return {...sample, reason: 'ambiguous peak'};
  if (best === 0 || best === scores.length - 1) return {...sample, reason: 'search boundary'};
  return {...sample, reason: 'candidate'};
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function span(points) {
  return points.at(-1).time - points[0].time;
}

function line(points) {
  const weights = points.map(({score, gap}) => score ** 2 * Math.min(1, gap * 4));
  const total = weights.reduce((sum, value) => sum + value, 0);
  const time = points.reduce((sum, point, index) => sum + point.time * weights[index], 0) / total;
  const lag = points.reduce((sum, point, index) => sum + point.lag * weights[index], 0) / total;
  let dx = 0;
  let dxy = 0;
  for (const [index, point] of points.entries()) {
    dx += weights[index] * (point.time - time) ** 2;
    dxy += weights[index] * (point.time - time) * (point.lag - lag);
  }
  const slope = dxy / dx;
  const offset = lag - slope * time;
  const rms = Math.sqrt(points.reduce((sum, point) => sum + (point.lag - slope * point.time - offset) ** 2, 0) / points.length);
  return {slope, offset, rms};
}

function competingTiming(candidates, inliers, {slope, offset, rms}) {
  const accepted = new Set(inliers);
  let previous;
  for (const point of candidates) {
    const residual = point.lag - offset - slope * point.time;
    if (accepted.has(point) || point.score < 0.72 || point.gap < 0.10
      || Math.abs(residual) < Math.max(0.0015, 3 * rms)) {
      previous = undefined;
      continue;
    }
    if (previous && Math.sign(previous.residual) === Math.sign(residual)
      && Math.abs(previous.residual - residual) <= Math.max(0.003, 0.001 * (point.time - previous.time))) {
      return true;
    }
    previous = {residual, time: point.time};
  }
  return false;
}

function fit(windows, duration) {
  const candidates = windows.filter(({reason}) => reason === 'candidate');
  const reject = (detail, shift = null) => {
    for (const point of candidates) if (point.reason === 'candidate') point.reason = 'unfitted match';
    return {status: 'uncertain', detail, windows, offset: null, tentativeLag: shift, ppm: null, usable: 0};
  };
  if (candidates.length < 2) return reject('Distinct shared audio could not be confirmed in multiple windows.');
  const shift = median(candidates.map(({lag}) => lag));
  if (candidates.length < 4 || span(candidates) < 4) {
    return reject('Distinct matches exist, but span less than the four-second fit requirement or fewer than four windows.', shift);
  }
  const slopes = [];
  const separation = Math.max(1, span(candidates) * 0.15);
  for (const [i, a] of candidates.entries()) {
    for (const b of candidates.slice(i + 1)) {
      if (b.time - a.time >= separation) slopes.push((b.lag - a.lag) / (b.time - a.time));
    }
  }
  const slope = median(slopes);
  const intercept = median(candidates.map(({lag, time}) => lag - slope * time));
  const deviations = candidates.map(({lag, time}) => Math.abs(lag - (intercept + time * slope)));
  const tolerance = Math.max(0.0007, Math.min(0.003, 4 * median(deviations)));
  const inliers = candidates.filter((_, index) => deviations[index] <= tolerance);
  if (inliers.length < Math.max(4, Math.ceil(candidates.length * 0.6)) || span(inliers) < 4) {
    candidates.forEach((point, index) => { if (deviations[index] > tolerance) point.reason = 'inconsistent lag'; });
    return reject('Window offsets do not support one stable clock slope.');
  }
  const model = line(inliers);
  const coveredSpan = span(inliers);
  const ppm = model.slope * 1e6;
  const accepted = new Set(inliers);
  if (competingTiming(candidates, inliers, model)) {
    for (const point of candidates) if (!accepted.has(point)) point.reason = 'inconsistent lag';
    return reject('Strong consecutive matches indicate a different timing regime. A single correction would be unsafe.');
  }
  if (Math.abs(ppm) > MAX_PPM || model.rms > 0.0018) {
    return reject('The measured clock slope or residual is outside this model’s reliable range.');
  }
  for (const point of candidates) point.reason = accepted.has(point) ? 'used in fit' : 'inconsistent lag';
  const strong = inliers.length >= 7 && coveredSpan >= 0.5 * duration && model.rms <= 0.0005;
  const inverted = inliers.filter(({polarity}) => polarity < 0).length > inliers.length / 2;
  return {...model, ppm, coveredSpan, confidence: strong ? 'strong' : 'usable', inverted, windows, usable: inliers.length, status: 'aligned'};
}

export function estimate(referenceTrack, targetTrack, {
  maxLag = 1.5, referenceChannel = 0, targetChannel = 0, onWindow,
} = {}) {
  if (!Number.isFinite(maxLag) || maxLag < 0.1 || maxLag > 5) throw new Error('Set the maximum lag between 0.1 and 5 seconds.');
  const reference = analysisSignal(referenceTrack, referenceChannel);
  const target = analysisSignal(targetTrack, targetChannel);
  const radius = Math.floor(maxLag * ANALYSIS_RATE);
  const count = Math.min(23, Math.max(5, Math.floor(referenceTrack.duration / 1.55)));
  const available = reference.length - WINDOW;
  const windows = [];
  if (available >= 0 && target.length >= WINDOW) {
    const sum = prefix(target);
    const positions = new Set(Array.from({length: count}, (_, index) => Math.round((index + 0.5) * available / count)));
    for (const start of positions) {
      windows.push(correlate(reference, target, sum, start, radius));
      onWindow?.(windows.length, positions.size);
    }
  }
  return {
    ...fit(windows, referenceTrack.duration),
    analysisRate: ANALYSIS_RATE,
    windowSeconds: WINDOW / ANALYSIS_RATE,
    maxLag,
  };
}
