import { DEFAULT_TABLE_RESPONSE, withTableResponse } from './table.js';
import { fitTableMeasurements, probeCsv, ROLL_TEST_SPEED, runTableProbe } from './table-lab.js';

const CASES = {
  roll: {
    chart: '滚动距离（cm）', unit: 'cm', scale: 100,
    instruction: '从录像中找一帧白球已经纯滚的时刻，测出这一刻的速度和此后到停球的距离。',
  },
  cushion: {
    chart: '白球速度（m/s）', unit: '%', scale: 100,
    instruction: '让白球无塞、垂直滚向库边，入库速度约 1.2 m/s。用紧邻碰撞的帧测量，回库速度除以入库速度。',
  },
  drop: {
    chart: '球底离台高度（cm）', unit: 'cm', scale: 100,
    instruction: '让球底距台呢 20 cm，垂直松手。测量第一次回弹到最高点时，球底距离台呢的高度。',
  },
};
const CURVE_COLORS = ['#9acaae', '#e8bd74'];

function plottedValue(probe, sample) {
  if (probe.kind === 'cushion') return Math.abs(sample.vx);
  if (probe.kind === 'drop') return sample.height * 100;
  return (sample.x - probe.samples[0].x) * 100;
}

function paintPlot(canvas, probes, duration, fraction) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  const pixelWidth = Math.round(width * scale);
  const pixelHeight = Math.round(height * scale);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const left = 37;
  const right = width - 13;
  const top = 9;
  const bottom = height - 24;
  const magnitude = 1.035 * Math.max(0.1, ...probes.flatMap(probe =>
    probe.samples.map(sample => plottedValue(probe, sample))));
  const x = time => left + time / duration * (right - left);
  const y = value => bottom - value / magnitude * (bottom - top);

  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#8ca79a';
  ctx.strokeStyle = '#294035';
  for (const ratio of [0, 0.5, 1]) {
    const axisY = y(ratio * magnitude);
    ctx.beginPath();
    ctx.moveTo(left, axisY);
    ctx.lineTo(right, axisY);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText((ratio * magnitude).toFixed(probes[0].kind === 'cushion' ? 1 : 0), left - 7, axisY + 4);
    ctx.textAlign = ratio === 0 ? 'left' : ratio === 1 ? 'right' : 'center';
    ctx.fillText((ratio * duration).toFixed(duration < 1 ? 2 : 1) + ' s', x(duration * ratio), height - 6);
  }

  const time = duration * fraction;
  ctx.lineWidth = 1.6;
  for (const [index, probe] of probes.entries()) {
    ctx.strokeStyle = ctx.fillStyle = CURVE_COLORS[index];
    ctx.beginPath();
    for (const [i, sample] of probe.samples.entries()) {
      const px = x(sample.time);
      const py = y(plottedValue(probe, sample));
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    }
    ctx.stroke();
    const current = probe.samples.find(sample => sample.time >= time) ?? probe.samples.at(-1);
    ctx.beginPath();
    ctx.arc(x(current.time), y(plottedValue(probe, current)), 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#e7ecd750';
  ctx.beginPath();
  ctx.moveTo(x(time), top);
  ctx.lineTo(x(time), bottom);
  ctx.stroke();
}

export function createTableLab(dialog, applyTable) {
  const get = id => dialog.querySelector('#' + id);
  const form = get('surface-measurements');
  const plot = get('lab-plot');
  const seek = get('lab-time');
  const replay = get('lab-replay');
  const apply = get('lab-apply');
  const restore = get('lab-defaults');
  const exportButton = get('lab-export');
  const choices = [...dialog.querySelectorAll('[data-probe]')];
  const tests = Object.keys(CASES);
  let table;
  let candidate;
  let observed;
  let predicted;
  let active = 'roll';
  let frame = 0;

  function draw() {
    if (!dialog.open) return;
    const traces = [observed[active], predicted?.[active]].filter(Boolean);
    const duration = Math.max(...traces.map(trace => trace.samples.at(-1).time));
    const fraction = Number(seek.value) / 1000;
    seek.style.setProperty('--fill', fraction * 100 + '%');
    get('lab-time-value').value = (fraction * duration).toFixed(2) + ' s';
    paintPlot(plot, traces, duration, fraction);
  }

  function redraw() {
    for (const choice of choices) {
      const kind = choice.dataset.probe;
      const { scale, unit } = CASES[kind];
      const measured = (predicted ?? observed)[kind].value;
      choice.setAttribute('aria-pressed', kind === active);
      choice.querySelector('span').textContent = (measured * scale).toFixed(1) + (unit === '%' ? '%' : ' cm');
    }
    get('lab-chart-label').textContent = CASES[active].chart;
    plot.setAttribute('aria-label', CASES[active].chart + '随时间变化');
    get('lab-fitted-key').hidden = !predicted;
    get('lab-instructions').textContent = CASES[active].instruction;
    draw();
  }

  function simulate(profile) {
    return Object.fromEntries(tests.map(kind => [kind, runTableProbe(profile, kind)]));
  }

  function stopReplay() {
    cancelAnimationFrame(frame);
    frame = 0;
    replay.textContent = '播放曲线';
  }

  function updateFit() {
    const numeric = name => {
      const input = form.elements.namedItem(name);
      return input.value === '' && !input.validity.badInput ? null : input.valueAsNumber;
    };
    const metric = name => {
      const value = numeric(name);
      return value === null ? null : value / 100;
    };
    const result = fitTableMeasurements(table, {
      roll: metric('roll'), cushion: metric('cushion'), drop: metric('drop'),
      rollSpeed: numeric('rollSpeed') ?? Number.NaN,
    });
    candidate = result.table;
    predicted = candidate === table ? null : simulate(candidate);
    get('lab-errors').textContent = Object.values(result.errors).join(' ');
    for (const kind of tests) form.elements.namedItem(kind).toggleAttribute('aria-invalid', Boolean(result.errors[kind]));
    apply.disabled = !predicted;
    exportButton.title = predicted ? '导出试算曲线和参数' : '导出当前球台曲线和参数';
    redraw();
  }

  for (const choice of choices) {
    choice.addEventListener('click', () => {
      stopReplay();
      seek.value = '1000';
      active = choice.dataset.probe;
      redraw();
    });
  }
  seek.addEventListener('input', () => { stopReplay(); draw(); });
  replay.addEventListener('click', () => {
    if (frame) {
      stopReplay();
      return;
    }
    replay.textContent = '暂停曲线';
    const trace = (predicted ?? observed)[active];
    const duration = Math.max(0.65, trace.samples.at(-1).time) * 1000;
    const from = performance.now() - duration * (Number(seek.value) % 1000) / 1000;
    const render = now => {
      seek.value = Math.min(1000, 1000 * (now - from) / duration);
      draw();
      if (seek.value === '1000') stopReplay();
      else frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);
  });

  form.addEventListener('input', () => { stopReplay(); updateFit(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (apply.disabled || !form.reportValidity()) return;
    dialog.close();
    applyTable(candidate);
  });
  restore.addEventListener('click', () => {
    const baseline = withTableResponse(table, DEFAULT_TABLE_RESPONSE);
    dialog.close();
    applyTable(baseline);
  });
  exportButton.addEventListener('click', () => {
    const data = probeCsv(candidate, Object.values(predicted ?? observed));
    const url = URL.createObjectURL(new Blob([data], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `luodai-${table.id}-${predicted ? 'fit' : 'current'}.csv`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  });
  dialog.addEventListener('close', stopReplay);
  new ResizeObserver(draw).observe(plot);

  return {
    open(profile) {
      table = profile;
      observed = simulate(table);
      form.reset();
      form.elements.namedItem('rollSpeed').value = ROLL_TEST_SPEED;
      restore.disabled = withTableResponse(table, DEFAULT_TABLE_RESPONSE) === table;
      active = 'roll';
      seek.value = '1000';
      get('lab-table-name').textContent = table.name;
      dialog.showModal();
      updateFit();
    },
  };
}
