import {MAX_EXPORT_VALUES, MAX_WAV_BYTES} from '/core/wav.js';
import {drawFit, drawWave} from '/charts.js';

const $ = (id) => document.getElementById(id);
const sessions = 4;
const byteBudget = 32 * 1024 * 1024;
const limits = {inspect: 10_000, demo: 10_000, analyze: 20_000, preview: 14_000, export: 30_000};
const seconds = (value) => `${value.toFixed(1)} s`;
const signed = (value, places) => `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(places)}`;
const formatLag = (value) => `${signed(value * 1000, 2)} ms`;
const followTrack = (id) => tracks.find((track) => track.id === id);
const sessionWaves = new Map();
let tracks = [];
let analyses = new Map();
let referenceId;
let targetId;
let nextId = 1;
let active;
let abortJob;
let at = 0;
let previewRows = [];
let downloadURL;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function notify(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function dropPreview() {
  for (const {url, audio} of previewRows) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
  }
  previewRows = [];
  $('snippets').replaceChildren();
}

function invalidate({resetCursor = true} = {}) {
  analyses = new Map();
  dropPreview();
  if (resetCursor) at = 0;
}

function updateAvailability() {
  const locked = Boolean(active);
  const fit = analyses.get(targetId);
  for (const id of ['demo', 'open', 'files', 'clear', 'reference', 'target', 'max-lag', 'playhead', 'export-span']) {
    $(id).disabled = locked;
  }
  document.querySelectorAll('#tracks button, #tracks select').forEach((node) => { node.disabled = locked; });
  $('measure').disabled = locked || tracks.length < 2;
  $('prepare').disabled = locked || fit?.status !== 'aligned';
  $('export').disabled = locked || fit?.status !== 'aligned';
  $('cancel').hidden = !locked;
}

function job(payload, message) {
  if (active) return Promise.reject(new Error('Wait for the current audio job.'));
  const worker = new Worker('/worker.js', {type: 'module'});
  active = worker;
  notify(message);
  updateAvailability();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('Audio job exceeded its time budget. Try a shorter recording or smaller lag range.')), limits[payload.job]);
    abortJob = () => finish(new Error('Audio job cancelled.'));
    function finish(error, result) {
      if (active !== worker) return;
      clearTimeout(timeout);
      worker.terminate();
      active = undefined;
      abortJob = undefined;
      updateAvailability();
      if (error) reject(error);
      else resolve(result);
    }
    worker.addEventListener('message', ({data}) => {
      if (active !== worker) return;
      if (data.kind === 'progress') notify(data.text);
      else if (data.kind === 'result') finish(null, data.result);
      else finish(new Error(data.text));
    });
    worker.addEventListener('error', () => finish(new Error('The local audio worker could not start or complete.')));
    try {
      worker.postMessage(payload);
    } catch {
      finish(new Error('The audio job could not be sent to the worker.'));
    }
  });
}

function taskOptions(select, list, choice) {
  select.replaceChildren();
  for (const track of list) {
    const option = el('option', track.name);
    option.value = track.id;
    select.append(option);
  }
  select.value = choice ?? '';
}

function draw() {
  const fit = analyses.get(targetId);
  for (const [id, canvas] of sessionWaves) {
    const track = followTrack(id);
    if (!track) continue;
    drawWave(canvas, track.audio.waves[track.channel], {
      color: id === referenceId ? '#18766e' : id === targetId ? '#264d80' : '#6a7683',
      duration: track.audio.duration,
      windows: id === referenceId ? fit?.windows : undefined,
      cursor: id === referenceId && fit?.status === 'aligned' ? at : undefined,
    });
  }
  if (fit) drawFit($('fit-chart'), fit, followTrack(referenceId).audio.duration);
  for (const item of previewRows) drawWave(item.canvas, item.wave);
}

function renderTracks() {
  sessionWaves.clear();
  const container = $('tracks');
  container.replaceChildren();
  $('clear').hidden = tracks.length === 0;
  $('settings').hidden = tracks.length < 2;
  if (!tracks.length) container.append(el('p', 'Add a reference and at least one recording of the same sound.', 'placeholder'));
  for (const track of tracks) {
    const card = el('article', undefined, 'track');
    const heading = el('div', undefined, 'track-heading');
    const name = el('h3', track.name);
    name.title = track.name;
    const role = track.id === referenceId ? 'Reference' : track.id === targetId ? 'Selected target' : 'Target';
    heading.append(name, el('span', role, track.id === referenceId ? 'tag ref' : 'tag'));
    const {audio} = track;
    const meta = el('p', `${seconds(audio.duration)} · ${(audio.rate / 1000).toLocaleString('en-US', {maximumFractionDigits: 3})} kHz · ${audio.channelCount === 1 ? 'mono' : 'stereo'}`, 'track-meta');
    const wave = el('canvas', undefined, 'track-wave');
    wave.setAttribute('role', 'img');
    wave.setAttribute('aria-label', `Waveform for ${track.name}`);
    sessionWaves.set(track.id, wave);
    const controls = el('div', undefined, 'track-actions');
    if (audio.channelCount > 1) {
      const label = el('label', 'Analysis');
      const input = el('select');
      input.setAttribute('aria-label', `Analysis channel for ${track.name}`);
      for (const [index, text] of ['Left channel', 'Right channel'].entries()) {
        const option = el('option', text);
        option.value = index;
        input.append(option);
      }
      input.value = track.channel;
      input.addEventListener('change', () => {
        track.channel = Number(input.value);
        invalidate();
        notify('Analysis channel changed. Measure again to calculate a new fit.');
        renderResult();
      });
      label.append(input);
      controls.append(label);
    } else controls.append(el('span', audio.codec === 3 ? '32-bit floating point' : `${audio.bits}-bit PCM`, 'track-codec'));
    const remove = el('button', 'Remove', 'quiet-button');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${track.name}`);
    remove.addEventListener('click', () => {
      tracks = tracks.filter(({id}) => id !== track.id);
      refreshSelection();
      invalidate();
      render();
      notify(`Removed ${track.name}.`);
    });
    controls.append(remove);
    card.append(heading, meta, wave, controls);
    container.append(card);
  }
  taskOptions($('reference'), tracks, referenceId);
  taskOptions($('target'), tracks.filter(({id}) => id !== referenceId), targetId);
}

function refreshSelection() {
  if (!followTrack(referenceId)) referenceId = tracks[0]?.id;
  if (targetId === referenceId || !followTrack(targetId)) targetId = tracks.find(({id}) => id !== referenceId)?.id;
}

function tableRows(windows) {
  $('windows').replaceChildren(...windows.map((window) => {
    const row = el('tr');
    row.className = window.reason === 'used in fit' ? 'valid' : 'uncertain';
    const data = [
      seconds(window.time), window.lag === undefined ? '—' : formatLag(window.lag),
      window.score === undefined ? '—' : window.score.toFixed(2), window.reason,
    ];
    row.append(...data.map((value) => el('td', value)));
    if (window.gap !== undefined) row.title = `Peak margin ${window.gap.toFixed(2)}${window.polarity < 0 ? ' · inverted polarity' : ''}`;
    return row;
  }));
  if (!windows.length) {
    const row = el('tr');
    const cell = el('td', 'No full analysis windows fit both recordings.');
    cell.colSpan = 4;
    row.append(cell);
    $('windows').append(row);
  }
}

function renderResult() {
  const fit = analyses.get(targetId);
  $('results').hidden = !fit;
  $('preview').hidden = fit?.status !== 'aligned';
  if (fit) {
    const present = fit.status === 'aligned';
    $('offset').textContent = present ? formatLag(fit.offset) : 'Unresolved';
    $('offset-detail').textContent = present ? (fit.offset >= 0 ? 'Target arrives later at time zero' : 'Target arrives earlier at time zero') :
      fit.tentativeLag === null ? 'Shared timing remains uncertain' : `Tentative observed lag ${formatLag(fit.tentativeLag)}`;
    $('ppm').textContent = present ? `${signed(fit.ppm, 1)} ppm` : '—';
    $('ppm-detail').textContent = present ? `Lag ${fit.ppm >= 0 ? 'increases' : 'decreases'} across the reference timeline` : 'Correction requires a stable fit';
    $('confidence').textContent = present ? (fit.confidence === 'strong' ? 'Strong' : 'Usable') : 'Uncertain';
    $('confidence-detail').textContent = present ?
      `${fit.usable}/${fit.windows.length} windows · ${(fit.rms * 1000).toFixed(2)} ms residual · within ±${fit.maxLag} s. Repeated passages outside the search can alias.` : fit.detail;
    tableRows(fit.windows);
    if (present) {
      const ref = followTrack(referenceId);
      const target = followTrack(targetId);
      const exportMode = $('export-span');
      const tooLong = ref.audio.frames * target.audio.channelCount > MAX_EXPORT_VALUES;
      exportMode.options[0].disabled = tooLong;
      if (tooLong) exportMode.value = 'clip';
      $('playhead').max = Math.max(0, Math.floor((ref.audio.duration - 4) * 10) / 10);
      $('playhead').value = at;
      $('playhead-label').textContent = seconds(at);
      $('export-format').textContent = `16-bit PCM · ${ref.audio.rate.toLocaleString('en-US')} Hz · ${target.audio.channelCount} channel${target.audio.channelCount === 1 ? '' : 's'}. ${tooLong ? 'Full export exceeds the sample cap. Use the selected preview span. ' : ''}Confidence depends on the ±${fit.maxLag} s search. Repetitions outside that range can still alias.${fit.inverted ? ' Matched polarity is inverted. Export preserves it.' : ''}`;
    }
  }
  updateAvailability();
  requestAnimationFrame(draw);
}

function render() {
  renderTracks();
  renderResult();
}

async function addFiles(fileList) {
  const files = Array.from(fileList);
  if (!files.length) return;
  if (files.length + tracks.length > sessions || files.reduce((sum, file) => sum + file.size, 0)
    + tracks.reduce((sum, item) => sum + item.file.size, 0) > byteBudget) {
    notify('A session supports four WAV files and 32 MiB of input in total.', true);
    return;
  }
  if (files.some((file) => file.size > MAX_WAV_BYTES)) {
    notify('An input WAV exceeds the 18 MiB file limit.', true);
    return;
  }
  try {
    const entries = files.map((file) => ({id: nextId++, name: file.name, file, channel: 0}));
    const {accepted, errors} = await job({job: 'inspect', entries}, 'Reading WAV files locally…');
    if (accepted.length) {
      tracks.push(...accepted);
      refreshSelection();
      invalidate();
      render();
    }
    notify(errors.length ? errors.join(' · ') : `Loaded ${accepted.length} WAV recording${accepted.length === 1 ? '' : 's'}.`, Boolean(errors.length));
  } catch (error) {
    notify(error.message, true);
  }
}

async function measure() {
  if (tracks.length < 2 || active) return;
  const maxLag = Number($('max-lag').value);
  if (!Number.isFinite(maxLag) || maxLag < 0.1 || maxLag > 5) {
    notify('Enter a maximum lag between 0.1 and 5 seconds.', true);
    return;
  }
  try {
    const entries = tracks.map(({id, file, channel}) => ({id, file, channel}));
    const result = await job({job: 'analyze', entries, referenceId, maxLag}, 'Measuring shared audio…');
    dropPreview();
    analyses = new Map(result.analyses);
    const aligned = result.analyses.filter(([, fit]) => fit.status === 'aligned').length;
    renderResult();
    notify(`Measured ${result.analyses.length} target${result.analyses.length === 1 ? '' : 's'} · ${aligned} stable clock fit${aligned === 1 ? '' : 's'}.`);
  } catch (error) {
    notify(error.message, true);
  }
}

async function openDemo() {
  try {
    const {accepted} = await job({job: 'demo'}, 'Generating three short demonstration recordings…');
    tracks = accepted;
    nextId = 4;
    referenceId = tracks[0].id;
    targetId = tracks[1].id;
    $('max-lag').value = 1.5;
    invalidate();
    render();
    await measure();
  } catch (error) {
    notify(error.message, true);
  }
}

async function prepare() {
  const fit = analyses.get(targetId);
  if (fit?.status !== 'aligned') return;
  try {
    const ref = followTrack(referenceId);
    const target = followTrack(targetId);
    const result = await job({job: 'preview', fit, at, ref, target}, 'Preparing a local four-second preview…');
    dropPreview();
    for (const {label, wave, buffer} of result.samples) {
      const url = URL.createObjectURL(new Blob([buffer], {type: 'audio/wav'}));
      const card = el('article', undefined, 'snippet');
      const canvas = el('canvas');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `${label} preview waveform`);
      const audio = el('audio');
      audio.src = url;
      audio.controls = true;
      audio.preload = 'metadata';
      audio.setAttribute('aria-label', label);
      audio.addEventListener('play', () => {
        document.querySelectorAll('audio').forEach((other) => { if (other !== audio) other.pause(); });
      });
      card.append(el('h3', label), canvas, audio);
      $('snippets').append(card);
      previewRows.push({url, canvas, wave, audio});
    }
    requestAnimationFrame(draw);
    notify(`Preview ready · ${seconds(result.start)} to ${seconds(result.start + result.length)} on the reference timeline.`);
  } catch (error) {
    notify(error.message, true);
  }
}

async function save() {
  const fit = analyses.get(targetId);
  if (fit?.status !== 'aligned') return;
  try {
    const target = followTrack(targetId);
    const {frames, rate} = followTrack(referenceId).audio;
    const clip = $('export-span').value === 'clip';
    const {buffer, clipped, ...metadata} = await job({
      job: 'export', fit, at, clip, target, referenceAudio: {frames, rate},
    }, 'Rendering aligned PCM WAV…');
    if (downloadURL) URL.revokeObjectURL(downloadURL);
    const url = URL.createObjectURL(new Blob([buffer], {type: 'audio/wav'}));
    downloadURL = url;
    const file = el('a');
    file.href = url;
    const stem = target.name.replace(/\.wave?$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-');
    file.download = `${stem}-aligned${clip ? '-preview' : ''}.wav`;
    document.body.append(file);
    file.click();
    file.remove();
    setTimeout(() => {
      if (downloadURL === url) {
        URL.revokeObjectURL(url);
        downloadURL = undefined;
      }
    }, 5000);
    notify(`Aligned WAV ready · ${seconds(metadata.frames / metadata.rate)} · ${clipped ? `${clipped} clipped samples` : 'no clipping'}.`);
  } catch (error) {
    notify(error.message, true);
  }
}

$('cancel').addEventListener('click', () => abortJob?.());
$('demo').addEventListener('click', openDemo);
$('open').addEventListener('click', () => $('files').click());
$('files').addEventListener('change', ({target}) => {
  void addFiles(target.files);
  target.value = '';
});
$('clear').addEventListener('click', () => {
  tracks = [];
  refreshSelection();
  invalidate();
  render();
  notify('Session cleared. Audio remains on your device.');
});
$('reference').addEventListener('change', () => {
  referenceId = Number($('reference').value);
  refreshSelection();
  invalidate();
  render();
  notify('Reference changed. Measure again to calculate a new fit.');
});
$('target').addEventListener('change', () => {
  targetId = Number($('target').value);
  at = 0;
  dropPreview();
  render();
});
$('max-lag').addEventListener('input', () => {
  invalidate({resetCursor: false});
  renderResult();
});
$('measure').addEventListener('click', measure);
$('prepare').addEventListener('click', prepare);
$('export').addEventListener('click', save);
$('playhead').addEventListener('input', () => {
  at = Number($('playhead').value);
  $('playhead-label').textContent = seconds(at);
  dropPreview();
  requestAnimationFrame(draw);
});
window.addEventListener('resize', () => requestAnimationFrame(draw));
render();
