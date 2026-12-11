import {decodeWav, encodePcm16, envelope, MAX_WAV_BYTES} from '/core/wav.js';
import {correct} from '/core/resample.js';
import {estimate} from '/core/estimate.js';
import {demoFiles} from '/core/demo.js';

async function read(file) {
  if (!(file instanceof Blob) || file.size > MAX_WAV_BYTES) throw new Error('WAV files must be at most 18 MiB each.');
  return decodeWav(await file.arrayBuffer());
}

function overview(audio) {
  const {frames, rate, duration, bits, codec, channels} = audio;
  return {frames, rate, duration, bits, codec, channelCount: channels.length, waves: channels.map((samples) => envelope(samples))};
}

async function inspect(entries) {
  const accepted = [];
  const errors = [];
  for (const entry of entries) {
    try {
      accepted.push({...entry, audio: overview(await read(entry.file))});
    } catch (error) {
      errors.push(`${entry.name}: ${error.message}`);
    }
  }
  return {accepted, errors};
}

async function analyze(entries, referenceId, maxLag) {
  const ref = entries.find(({id}) => id === referenceId);
  const reference = await read(ref.file);
  const targets = entries.filter(({id}) => id !== referenceId);
  const analyses = [];
  for (const [index, entry] of targets.entries()) {
    const target = await read(entry.file);
    analyses.push([entry.id, estimate(reference, target, {
      maxLag,
      referenceChannel: ref.channel,
      targetChannel: entry.channel,
      onWindow(window, total) {
        if (window === 1 || window % 4 === 0 || window === total) {
          self.postMessage({kind: 'progress', text: `Comparison ${index + 1} of ${targets.length} · window ${window} of ${total}`});
        }
      },
    })]);
  }
  return {analyses};
}

async function preview({ref, target, fit, at}) {
  const reference = await read(ref.file);
  const audio = await read(target.file);
  const {start, length} = previewSpan(reference, at);
  const original = correct(audio, reference, {status: 'aligned', offset: 0, slope: 0}, start, length);
  const aligned = correct(audio, reference, fit, start, length);
  const referenceSlice = {rate: reference.rate, frames: length, channels: reference.channels.map((channel) => channel.subarray(start, start + length))};
  const samples = [
    ['Reference', referenceSlice, ref.channel],
    ['Target before correction', original, target.channel],
    ['Target after correction', aligned, target.channel],
  ].map(([label, recording, channel]) => ({
    label, wave: envelope(recording.channels[channel], 260), ...encodePcm16(recording),
  }));
  return {start: start / reference.rate, length: length / reference.rate, samples};
}

function previewSpan(reference, at) {
  const length = Math.min(reference.frames, reference.rate * 4);
  return {length, start: Math.min(reference.frames - length, Math.round(reference.rate * at))};
}

self.addEventListener('message', async ({data}) => {
  try {
    let result;
    let transfers = [];
    if (data.job === 'inspect') {
      result = await inspect(data.entries);
    } else if (data.job === 'demo') {
      result = await inspect(demoFiles().map(({name, contents}, index) => ({
        id: index + 1, name, file: new Blob([contents], {type: 'audio/wav'}), channel: 0,
      })));
    } else if (data.job === 'analyze') {
      result = await analyze(data.entries, data.referenceId, data.maxLag);
    } else if (data.job === 'preview') {
      result = await preview(data);
      transfers = result.samples.map(({buffer}) => buffer);
    } else if (data.job === 'export') {
      const target = await read(data.target.file);
      const ref = data.referenceAudio;
      const {start, length} = data.clip ? previewSpan(ref, data.at) : {start: 0, length: ref.frames};
      const corrected = correct(target, ref, data.fit, start, length);
      result = {...encodePcm16(corrected), rate: corrected.rate, frames: corrected.frames, channels: corrected.channels.length};
      transfers = [result.buffer];
    } else {
      throw new Error('Unsupported audio job.');
    }
    self.postMessage({kind: 'result', result}, transfers);
  } catch (error) {
    self.postMessage({kind: 'failure', text: error.message});
  }
});
