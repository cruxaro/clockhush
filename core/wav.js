export const MAX_WAV_BYTES = 18 * 1024 * 1024;
export const MAX_SAMPLE_VALUES = 6_000_000;
export const MAX_EXPORT_VALUES = MAX_SAMPLE_VALUES;
const MAX_SECONDS = 150;

function fail(message) {
  throw new Error(message);
}

function identifier(data, position) {
  return String.fromCharCode(data.getUint8(position), data.getUint8(position + 1), data.getUint8(position + 2), data.getUint8(position + 3));
}

const EXTENSIBLE_TAIL = [0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71];

export function decodeWav(value) {
  const array = value instanceof ArrayBuffer ? new Uint8Array(value) : value;
  if (!(array instanceof Uint8Array) || array.byteLength < 44 || array.byteLength > MAX_WAV_BYTES) {
    fail('Use a WAV file between 44 bytes and 18 MiB.');
  }
  const data = new DataView(array.buffer, array.byteOffset, array.byteLength);
  if (identifier(data, 0) !== 'RIFF' || identifier(data, 8) !== 'WAVE') fail('Use little-endian RIFF/WAVE audio.');
  const end = data.getUint32(4, true) + 8;
  if (end < 44 || end > data.byteLength) fail('The RIFF extent is truncated.');
  let format;
  let payload;
  let position = 12;
  let chunks = 0;
  while (position < end) {
    if (++chunks > 256 || position + 8 > end) fail('Invalid or excessive RIFF chunks.');
    const name = identifier(data, position);
    const size = data.getUint32(position + 4, true);
    const start = position + 8;
    position = start + size + (size & 1);
    if (position > end) fail('WAV chunk data or padding is truncated.');
    if (name === 'fmt ') {
      if (format || size < 16) fail('Invalid or repeated WAV format chunk.');
      let codec = data.getUint16(start, true);
      const channels = data.getUint16(start + 2, true);
      const rate = data.getUint32(start + 4, true);
      const byteRate = data.getUint32(start + 8, true);
      const blockAlign = data.getUint16(start + 12, true);
      const bits = data.getUint16(start + 14, true);
      if (codec === 0xfffe) {
        if (size < 40 || data.getUint16(start + 16, true) < 22 || data.getUint16(start + 16, true) + 18 > size
          || !EXTENSIBLE_TAIL.every((byte, index) => data.getUint8(start + 28 + index) === byte)) {
          fail('Unsupported WAVE_FORMAT_EXTENSIBLE subtype.');
        }
        codec = data.getUint32(start + 24, true);
        const valid = data.getUint16(start + 18, true);
        if (!valid || valid > bits || (codec === 3 && valid !== 32)) fail('Invalid extensible valid-bit declaration.');
      }
      if (!((codec === 1 && [8, 16, 24, 32].includes(bits)) || (codec === 3 && bits === 32))) {
        fail('Supported WAV formats are integer PCM 8/16/24/32-bit and IEEE float32.');
      }
      if (channels < 1 || channels > 2 || rate < 8000 || rate > 96000
        || blockAlign !== channels * bits / 8 || byteRate !== rate * blockAlign) {
        fail('Use mono or stereo WAV at 8–96 kHz with consistent frame size.');
      }
      format = {codec, channels, rate, blockAlign, bits};
    } else if (name === 'data') {
      if (payload) fail('Use a WAV file with one data chunk.');
      payload = {start, size};
    }
  }
  if (!format || !payload || payload.size === 0 || payload.size % format.blockAlign) fail('WAV is missing complete audio frames.');
  const frames = payload.size / format.blockAlign;
  const duration = frames / format.rate;
  if (frames * format.channels > MAX_SAMPLE_VALUES || duration > MAX_SECONDS) {
    fail('WAV exceeds six million sample values or 150 seconds.');
  }

  const channels = Array.from({length: format.channels}, () => new Float32Array(frames));
  const step = format.bits / 8;
  let cursor = payload.start;
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of channels) {
      let sample;
      if (format.codec === 3) {
        sample = data.getFloat32(cursor, true);
        if (!Number.isFinite(sample)) fail('WAV contains a non-finite float sample.');
      } else if (step === 1) sample = (data.getUint8(cursor) - 128) / 128;
      else if (step === 2) sample = data.getInt16(cursor, true) / 32768;
      else if (step === 3) {
        const value = data.getUint16(cursor, true) | (data.getUint8(cursor + 2) << 16);
        sample = ((value << 8) >> 8) / 8388608;
      } else sample = data.getInt32(cursor, true) / 2147483648;
      channel[frame] = sample;
      cursor += step;
    }
  }
  return {channels, rate: format.rate, frames, duration, bits: format.bits, codec: format.codec};
}

export function encodePcm16({rate, frames, channels}) {
  if (!Number.isSafeInteger(rate) || rate < 8000 || rate > 96000
    || !Number.isSafeInteger(frames) || frames < 1 || !Array.isArray(channels) || channels.length < 1
    || channels.length > 2 || frames * channels.length > MAX_EXPORT_VALUES || channels.some((row) => row.length !== frames)) {
    fail('Corrected output exceeds the bounded PCM WAV format.');
  }
  const size = frames * channels.length * 2;
  const buffer = new ArrayBuffer(44 + size);
  const view = new DataView(buffer);
  const tag = (position, name) => [...name].forEach((char, index) => view.setUint8(position + index, char.charCodeAt(0)));
  tag(0, 'RIFF');
  view.setUint32(4, 36 + size, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels.length, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels.length * 2, true);
  view.setUint16(32, channels.length * 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, size, true);
  let clipped = 0;
  let cursor = 44;
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of channels) {
      const sample = channel[frame];
      if (!Number.isFinite(sample)) fail('Cannot export a non-finite sample.');
      if (sample < -1 || sample > 1) clipped++;
      view.setInt16(cursor, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true);
      cursor += 2;
    }
  }
  return {buffer, clipped};
}

export function envelope(samples, maxColumns = 360) {
  const count = Math.min(samples.length, maxColumns);
  return Array.from({length: count}, (_, index) => {
    let low = Infinity;
    let high = -Infinity;
    const end = Math.floor((index + 1) * samples.length / count);
    for (let position = Math.floor(index * samples.length / count); position < end; position++) {
      low = Math.min(low, samples[position]);
      high = Math.max(high, samples[position]);
    }
    return [low, high];
  });
}
