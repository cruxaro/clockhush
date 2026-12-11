const ink = '#425465';
const pale = '#dde7e4';
const teal = '#167a6c';
const orange = '#ab562c';

function drawContext(canvas) {
  const width = Math.round(canvas.clientWidth);
  const height = Math.round(canvas.clientHeight);
  if (width < 1 || height < 1) return null;
  const ratio = Math.min(2, devicePixelRatio || 1);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  return {ctx, width, height};
}

export function drawWave(canvas, values, {windows = [], duration, cursor, color = teal} = {}) {
  const view = drawContext(canvas);
  if (!view) return;
  const {ctx, width, height} = view;
  const half = height / 2;
  ctx.strokeStyle = pale;
  ctx.beginPath();
  ctx.moveTo(0, half);
  ctx.lineTo(width, half);
  ctx.stroke();
  if (!values.length) return;
  const amplitude = Math.max(0.13, ...values.map(([low, high]) => Math.max(Math.abs(low), Math.abs(high))));
  ctx.strokeStyle = color;
  ctx.beginPath();
  for (const [index, [low, high]] of values.entries()) {
    const x = (index + 0.5) * width / values.length;
    ctx.moveTo(x, half - high / amplitude * (half - 3));
    ctx.lineTo(x, half - low / amplitude * (half - 3));
  }
  ctx.stroke();
  if (!duration) return;
  for (const window of windows) {
    ctx.fillStyle = window.reason === 'used in fit' ? teal : orange;
    ctx.fillRect(window.time / duration * width - 1.25, height - 3, 2.5, 3);
  }
  if (Number.isFinite(cursor)) {
    ctx.strokeStyle = '#1d3448';
    ctx.beginPath();
    const x = cursor / duration * width;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
}

const milliseconds = (seconds) => seconds * 1000;

export function drawFit(canvas, result, duration) {
  const view = drawContext(canvas);
  if (!view || !result) return;
  const {ctx, width, height} = view;
  const left = 51;
  const right = width - 12;
  const top = 10;
  const bottom = height - 25;
  const x = (time) => left + (right - left) * time / Math.max(0.1, duration);
  const observations = result.windows.filter(({lag}) => lag !== undefined);
  const lines = result.status === 'aligned' ? [result.offset, result.offset + result.slope * duration] : [];
  const values = [...lines, ...observations.map(({lag}) => lag)];
  let minimum = values.length ? Math.min(...values) : -0.002;
  let maximum = values.length ? Math.max(...values) : 0.002;
  const padding = Math.max(0.0007, (maximum - minimum) * 0.13);
  minimum -= padding;
  maximum += padding;
  const y = (lag) => bottom - (bottom - top) * (lag - minimum) / (maximum - minimum);
  ctx.font = '10px ui-monospace, monospace';
  ctx.lineWidth = 1;
  for (let tick = 0; tick < 4; tick++) {
    const at = minimum + (maximum - minimum) * tick / 3;
    const level = y(at);
    ctx.strokeStyle = pale;
    ctx.beginPath();
    ctx.moveTo(left, level);
    ctx.lineTo(right, level);
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.textAlign = 'right';
    ctx.fillText(milliseconds(at).toFixed(1), left - 5, level + 3);
  }
  ctx.textAlign = 'left';
  ctx.fillText('ms', 3, 10);
  for (let tick = 0; tick < 5; tick++) {
    const time = duration * tick / 4;
    ctx.fillStyle = ink;
    ctx.textAlign = tick === 0 ? 'left' : tick === 4 ? 'right' : 'center';
    ctx.fillText(`${time.toFixed(1)} s`, x(time), height - 4);
  }
  if (lines.length) {
    ctx.strokeStyle = teal;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(left, y(lines[0]));
    ctx.lineTo(right, y(lines[1]));
    ctx.stroke();
  }
  for (const window of result.windows) {
    const accepted = window.reason === 'used in fit';
    const location = x(window.time);
    const level = window.lag === undefined ? bottom - 1 : y(window.lag);
    ctx.fillStyle = accepted ? teal : orange;
    if (accepted) {
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = '#f4faf8';
      ctx.beginPath();
      ctx.arc(location, level, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      const size = window.lag === undefined ? 3 : 5;
      ctx.fillRect(location - size / 2, level - size / 2, size, size);
    }
  }
}
