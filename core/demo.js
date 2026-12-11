import {encodePcm16} from './wav.js';

export function makeRecording({seed = 3651, seconds = 32, rate = 8000, offset = 0, ppm = 0, noise = 0.025,
  noiseSeed = 1735269, quiet = false, kind = 'shared', stereo = false, inverted = false} = {}) {
  const frames = Math.floor(seconds * rate);
  const channels = [new Float32Array(frames)];
  if (stereo) channels.push(new Float32Array(frames));
  const random = (index, salt) => {
    let value = Math.imul(index ^ salt, 1597334677);
    value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
    return ((value ^ (value >>> 16)) >>> 0) / 2147483648 - 1;
  };
  function blend(time, frequency, salt) {
    const index = time * frequency;
    const lo = Math.floor(index);
    const u = index - lo;
    const ease = u * u * (3 - 2 * u);
    return random(lo, salt) * (1 - ease) + random(lo + 1, salt) * ease;
  }
  for (let index = 0; index < frames; index++) {
    const t = (index / rate - offset) / (1 + ppm * 1e-6);
    if (kind === 'silent' || t < 0 || (quiet && t > 11 && t < 14)) continue;
    const envelope = 0.56 + 0.22 * Math.sin(t * 1.17) + 0.18 * Math.cos(t * 2.17);
    const signal = kind === 'tone' ? 0.45 * Math.sin(2 * Math.PI * 331 * t) :
        envelope * (0.48 * blend(t, 680, seed) + 0.25 * blend(t, 1830, seed + 191) + 0.18 * blend(t, 223, seed - 43));
    const polarity = inverted ? -1 : 1;
    channels[0][index] = signal * polarity * 0.86 + noise * random(index, noiseSeed);
    if (stereo) channels[1][index] = signal * polarity * 0.58 + noise * random(index, noiseSeed - 239);
  }
  return {rate, frames, channels, duration: frames / rate};
}

export function demoFiles() {
  const examples = [
    ['Reference · desk.wav', {quiet: true, noiseSeed: 31416}],
    ['Handheld · near.wav', {seconds: 32.3, rate: 11025, offset: 0.142, ppm: 380, stereo: true, quiet: true, noiseSeed: 27182}],
    ['Backup · wide.wav', {seconds: 31.9, rate: 12000, offset: -0.087, ppm: -260, quiet: true, noiseSeed: 57721}],
  ];
  return examples.map(([name, opts]) => ({name, contents: encodePcm16(makeRecording(opts)).buffer}));
}
