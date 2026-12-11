import './style.css';
import Chart from 'chart.js/auto';

const DEVICE_ID = 'bomba-01';
const LIVE_WINDOW = 120; // lecturas que se mantienen en las gráficas en vivo

const VARS = {
  current: { label: 'Corriente', unit: 'A', decimals: 3, color: '#10b981' },
  vibration: { label: 'Vibración', unit: 'g', decimals: 4, color: '#38bdf8' },
  temperature: { label: 'Temperatura', unit: '°C', decimals: 2, color: '#fb7185' },
  flow: { label: 'Caudal', unit: 'L/min', decimals: 2, color: '#a78bfa' },
};
const DETECTORS = [
  { key: 'threshold', label: 'Umbrales (referencia)' },
  { key: 'z-score', label: 'Z-score en ventana' },
  { key: 'ewma', label: 'EWMA (cambios sostenidos)' },
  { key: 'mad', label: 'Mediana / MAD' },
];
const SOURCE_STYLE = {
  hardware: ['Hardware', 'bg-emerald-600 text-white'],
  simulator: ['Simulador', 'bg-sky-600 text-white'],
  replay: ['Reproducción', 'bg-amber-500 text-black'],
};
const CONDITION_LABEL = {
  unlabeled: 'Sin etiqueta',
  normal: 'Normal',
  induced_anomaly: 'Anomalía inducida',
  real_fault: 'Falla real',
};

const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = { live: [], anomalies: [], device: null, history: [] };

// ---------------- Tema ----------------
function applyTheme(theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  try { localStorage.setItem('dwssr-theme', theme); } catch {}
  $('theme-toggle').textContent = theme === 'dark' ? '☀️ Modo claro' : '🌙 Modo nocturno';
  Object.values(charts).forEach((c) => c.update());
}
$('theme-toggle').addEventListener('click', () =>
  applyTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark')
);

// ---------------- Utilidades ----------------
function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function fmtVal(key, v) {
  return typeof v === 'number' ? v.toFixed(VARS[key].decimals) : '—';
}
function det(m, algorithm) {
  return (m.detectors || []).find((d) => d.algorithm === algorithm);
}
async function api(url, options) {
  const res = await fetch(url, options);
  const json = await res.json();
  if (!res.ok || json.ok === false) throw new Error(json.error || `Error ${res.status}`);
  return json;
}

// ---------------- KPIs ----------------
$('kpis').innerHTML = Object.entries(VARS)
  .map(
    ([key, v]) => `
  <div class="card">
    <div class="flex items-center justify-between"><span class="card-title">${v.label}</span><span class="chip">${v.unit}</span></div>
    <div id="kpi-${key}" class="mt-2 text-3xl font-bold" style="color:${v.color}">--</div>
    <div id="kpi-${key}-meta" class="text-xs text-slate-500 dark:text-slate-400">Esperando lecturas...</div>
  </div>`
  )
  .join('');

function renderKpis() {
  const latest = state.live[state.live.length - 1];
  if (!latest) return;
  for (const key of Object.keys(VARS)) {
    const v = latest.readings?.[key];
    $(`kpi-${key}`).textContent = typeof v === 'number' ? `${fmtVal(key, v)} ${VARS[key].unit}` : 'Sin sensor';
    $(`kpi-${key}-meta`).textContent = (latest.missing || []).includes(key)
      ? `Sensor sin respuesta · ${fmtTime(latest.timestamp)}`
      : `Última lectura: ${fmtTime(latest.timestamp)}`;
  }
}

// ---------------- Gráficas ----------------
const charts = {};
for (const [key, v] of Object.entries(VARS)) {
  charts[key] = new Chart($(`chart-${key}`), {
    type: 'line',
    data: {
      labels: [],
      datasets: [{
        label: `${v.label} (${v.unit})`,
        data: [],
        borderColor: v.color,
        backgroundColor: `${v.color}22`,
        fill: true,
        tension: 0.25,
        spanGaps: false,
        pointRadius: [],
        pointBackgroundColor: [],
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { labels: { color: '#94a3b8', boxWidth: 12 } } },
      scales: {
        x: { ticks: { color: '#94a3b8', maxTicksLimit: 6 }, grid: { color: 'rgba(148,163,184,0.1)' } },
        y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.1)' } },
      },
    },
  });
}

function renderCharts() {
  for (const key of Object.keys(VARS)) {
    const c = charts[key];
    const ds = c.data.datasets[0];
    c.data.labels = state.live.map((m) => fmtTime(m.timestamp));
    ds.data = state.live.map((m) => (typeof m.readings?.[key] === 'number' ? m.readings[key] : null));
    const flagged = state.live.map((m) => m.analysis?.isAnomaly && (det(m, m.analysis.algorithm)?.affectedVariables || []).includes(key));
    ds.pointRadius = flagged.map((f) => (f ? 4 : 0));
    ds.pointBackgroundColor = flagged.map((f) => (f ? '#ef4444' : VARS[key].color));
    c.update();
  }
}

// ---------------- Detectores y salud ----------------
function renderDetectors() {
  const n = state.live.length;
  $('window-chip').textContent = `${n} lecturas`;
  const latest = state.live[n - 1];
  $('detector-summary').innerHTML = DETECTORS.map(({ key, label }) => {
    const alerts = state.live.filter((m) => det(m, key)?.isAnomaly).length;
    const last = latest ? det(latest, key) : null;
    const status = !last ? '—' : last.warmingUp ? 'Calentando' : last.isAnomaly ? 'ALERTA' : 'Normal';
    const color = !last || last.warmingUp ? 'bg-slate-500' : last.isAnomaly ? 'bg-rose-600' : 'bg-emerald-600';
    return `<div class="flex items-center justify-between gap-2">
      <div><div class="font-medium">${label}</div><div class="text-xs text-slate-500">${alerts} alertas en ventana · puntuación ${last ? last.score : '—'}</div></div>
      <span class="rounded-full px-2 py-0.5 text-xs font-semibold text-white ${color}">${status}</span>
    </div>`;
  }).join('');

  const evaluated = state.live.filter((m) => m.analysis);
  if (!evaluated.length) return;
  const normal = evaluated.filter((m) => !m.analysis.isAnomaly).length;
  const pct = Math.round((normal / evaluated.length) * 100);
  const circ = 2 * Math.PI * 48;
  $('health-ring').style.strokeDashoffset = circ - (pct / 100) * circ;
  $('health-percent').textContent = `${pct}%`;
  $('health-summary').textContent = `${normal} de ${evaluated.length} lecturas recientes sin alerta (${evaluated[0].analysis.algorithm})`;
}

// ---------------- Estado del dispositivo ----------------
function renderDevice() {
  const d = state.device;
  const latest = state.live[state.live.length - 1];
  const source = latest?.source || d?.source;
  const [label, cls] = SOURCE_STYLE[source] || ['--', 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'];
  $('source-badge').className = `rounded-full px-3 py-1 text-xs font-semibold ${cls}`;
  $('source-badge').textContent = `Fuente: ${label}`;

  const status = d?.status || 'unknown';
  const map = { online: ['Online', 'bg-emerald-500'], stale: ['Sin datos recientes', 'bg-amber-500'], offline: ['Offline', 'bg-rose-500'] };
  const [txt, dot] = map[status] || ['Sin datos', 'bg-slate-400'];
  $('device-status-text').textContent = txt;
  $('device-dot').className = `h-2 w-2 rounded-full ${dot}`;

  const power = d?.pumpPower ?? latest?.pumpPower;
  $('pump-now').textContent = `Potencia: ${typeof power === 'number' ? `${power}%` : '--'}`;
  $('run-now').textContent = d?.runId || latest?.runId || '--';
  const cond = latest?.condition || d?.condition;
  $('condition-chip').textContent = `Etiqueta: ${CONDITION_LABEL[cond] || '--'}`;
}

async function refreshHealth() {
  try {
    const h = await fetch('/api/health').then((r) => r.json());
    $('link-badge').textContent = `MQTT: ${h.mqtt === 'connected' ? 'OK' : 'NO'} · BD: ${h.database === 'connected' ? 'OK' : 'NO'} · descartados: ${h.ingest?.discarded ?? 0}`;
  } catch {
    $('link-badge').textContent = 'Servidor sin respuesta';
  }
}

// ---------------- Alertas y calendario ----------------
function renderAlerts() {
  const filter = $('alerts-filter').value;
  const list = state.anomalies.filter((a) => !filter || a.algorithm === filter).slice(0, 30);
  $('alerts-list').innerHTML = list.length
    ? list.map((a) => {
        const crit = a.result?.severity === 'critical';
        return `<li class="rounded-lg border-l-4 ${crit ? 'border-rose-500' : 'border-amber-500'} bg-slate-50 p-2 dark:bg-slate-800/60">
          <div class="flex justify-between font-semibold"><span>${esc(a.algorithm)} · ${esc(a.result?.score)}</span><span>${fmtTime(a.timestamp)}</span></div>
          <div class="text-slate-500 dark:text-slate-400">${esc(a.result?.reason)}</div>
          <div class="text-slate-400">${esc(a.runId)} · ${esc(CONDITION_LABEL[a.experimentalLabel] || a.experimentalLabel)}</div>
        </li>`;
      }).join('')
    : '<li class="text-slate-500">Sin anomalías registradas todavía.</li>';
}
$('alerts-filter').addEventListener('change', renderAlerts);

function dayKey(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

async function renderDays() {
  const from = new Date(Date.now() - 28 * 86400000).toISOString();
  const [runs, anomalies] = await Promise.all([
    api('/api/runs').then((j) => j.data),
    api(`/api/anomalies?limit=2000&from=${from}`).then((j) => j.data),
  ]);
  const primary = (await api('/api/detectors')).data.primary;
  const primaryName = primary === 'zscore' ? 'z-score' : primary;

  const withData = new Set();
  for (const r of runs) {
    for (let t = new Date(r.start).setHours(0, 0, 0, 0); t <= new Date(r.end).getTime(); t += 86400000) withData.add(dayKey(t));
  }
  const byDay = new Map();
  for (const a of anomalies.filter((x) => x.algorithm === primaryName)) {
    const k = dayKey(a.timestamp);
    const prev = byDay.get(k) || { count: 0, critical: 0 };
    prev.count++;
    if (a.result?.severity === 'critical') prev.critical++;
    byDay.set(k, prev);
  }

  let clean = 0;
  const cells = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const k = dayKey(d);
    const an = byDay.get(k);
    let cls = 'bg-slate-200 text-slate-500 dark:bg-slate-800';
    let title = `${k}: sin registros`;
    if (an) {
      cls = an.critical ? 'bg-rose-500 text-white' : 'bg-amber-500 text-black';
      title = `${k}: ${an.count} alerta(s)`;
    } else if (withData.has(k)) {
      cls = 'bg-emerald-500 text-white';
      title = `${k}: sin problemas`;
      clean++;
    }
    cells.push(`<div title="${title}" class="grid aspect-square place-items-center rounded-md text-xs ${cls}">${d.getDate()}</div>`);
  }
  $('days-grid').innerHTML = cells.join('');
  $('clean-days-chip').textContent = `${clean} días limpios`;
}

// ---------------- Control ----------------
function controlMsg(text, error = false) {
  $('control-msg').textContent = text;
  $('control-msg').className = `min-h-4 text-xs ${error ? 'text-rose-500' : 'text-slate-500 dark:text-slate-400'}`;
}
async function postJson(url, body) {
  return api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

$('pump-slider').addEventListener('input', (e) => ($('pump-slider-value').textContent = `${e.target.value}%`));
$('pump-on').addEventListener('click', async () => {
  const power = Number($('pump-slider').value);
  try {
    await postJson(`/api/devices/${DEVICE_ID}/pump`, { power });
    controlMsg(`Comando enviado: bomba al ${power}%`);
  } catch (e) { controlMsg(e.message, true); }
});
$('pump-off').addEventListener('click', async () => {
  try {
    await postJson(`/api/devices/${DEVICE_ID}/pump`, { power: 0 });
    controlMsg('Comando enviado: bomba apagada');
  } catch (e) { controlMsg(e.message, true); }
});
document.querySelectorAll('[data-run]').forEach((btn) =>
  btn.addEventListener('click', async () => {
    try {
      const r = await postJson(`/api/devices/${DEVICE_ID}/run`, { condition: btn.dataset.run });
      controlMsg(`Nueva corrida ${r.runId} (${CONDITION_LABEL[r.condition]})`);
      state.live = [];
      renderAll();
      loadRuns();
    } catch (e) { controlMsg(e.message, true); }
  })
);
document.querySelectorAll('[data-label]').forEach((btn) =>
  btn.addEventListener('click', async () => {
    try {
      await postJson(`/api/devices/${DEVICE_ID}/condition`, { condition: btn.dataset.label });
      controlMsg(`Etiqueta cambiada a: ${CONDITION_LABEL[btn.dataset.label]}`);
    } catch (e) { controlMsg(e.message, true); }
  })
);

// ---------------- Historial ----------------
async function loadRuns() {
  const runs = (await api('/api/runs')).data;
  const sel = $('hist-run');
  const current = sel.value;
  sel.innerHTML = '<option value="">Todas</option>' + runs
    .map((r) => `<option value="${esc(r._id)}">${esc(r._id)} · ${r.samples} lect. · ${esc(r.sources.join('/'))} · ${esc(r.conditions.map((c) => CONDITION_LABEL[c] || c).join('/'))}</option>`)
    .join('');
  sel.value = current;
}

$('hist-load').addEventListener('click', async () => {
  const params = new URLSearchParams({ limit: '5000', order: 'asc', deviceId: DEVICE_ID });
  if ($('hist-run').value) params.set('runId', $('hist-run').value);
  if ($('hist-from').value) params.set('from', new Date($('hist-from').value).toISOString());
  if ($('hist-to').value) params.set('to', new Date($('hist-to').value).toISOString());
  try {
    state.history = (await api(`/api/measurements?${params}`)).data;
  } catch (e) {
    $('hist-info').textContent = e.message;
    return;
  }
  const mark = (m, a) => {
    const d = det(m, a);
    return !d ? '—' : d.warmingUp ? '…' : d.isAnomaly ? '<span class="font-bold text-rose-500">ALERTA</span>' : 'ok';
  };
  $('hist-body').innerHTML = state.history.slice(-1000).map((m) => `
    <tr class="border-b border-slate-100 dark:border-slate-800">
      <td class="p-1 whitespace-nowrap">${new Date(m.timestamp).toLocaleString('es-MX')}</td>
      <td class="p-1 font-mono">${esc(m.runId)}</td><td class="p-1">${esc(SOURCE_STYLE[m.source]?.[0] || m.source)}</td>
      <td class="p-1">${esc(CONDITION_LABEL[m.condition] || m.condition)}</td><td class="p-1">${m.pumpPower ?? '—'}</td>
      ${Object.keys(VARS).map((k) => `<td class="p-1">${fmtVal(k, m.readings?.[k])}</td>`).join('')}
      <td class="p-1">${mark(m, 'threshold')}</td><td class="p-1">${mark(m, 'z-score')}</td><td class="p-1">${mark(m, 'ewma')}</td><td class="p-1">${mark(m, 'mad')}</td>
    </tr>`).join('');
  $('hist-info').textContent = `${state.history.length} lecturas encontradas${state.history.length > 1000 ? ' (la tabla muestra las últimas 1000; el CSV trae todas)' : ''}.`;
  $('hist-csv').disabled = state.history.length === 0;
});

$('hist-csv').addEventListener('click', () => {
  const header = ['timestamp', 'deviceId', 'runId', 'source', 'condition', 'pumpPower', ...Object.keys(VARS), 'threshold', 'zscore', 'ewma', 'mad'];
  const rows = state.history.map((m) => [
    new Date(m.timestamp).toISOString(), m.deviceId, m.runId, m.source, m.condition, m.pumpPower ?? '',
    ...Object.keys(VARS).map((k) => m.readings?.[k] ?? ''),
    ...['threshold', 'z-score', 'ewma', 'mad'].map((a) => (det(m, a)?.isAnomaly ? 1 : 0)),
  ]);
  const csv = [header, ...rows].map((r) => r.join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `${$('hist-run').value || 'historial'}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------------- Tiempo real (SSE con respaldo por consulta) ----------------
function renderAll() {
  renderKpis();
  renderCharts();
  renderDetectors();
  renderDevice();
}

function pushMeasurement(m) {
  if (m.deviceId !== DEVICE_ID) return;
  state.live.push(m);
  if (state.live.length > LIVE_WINDOW) state.live.shift();
  renderAll();
}

async function initialLoad() {
  const [dev, meas, anom] = await Promise.all([
    api('/api/devices'),
    api(`/api/measurements?limit=${LIVE_WINDOW}&deviceId=${DEVICE_ID}`),
    api('/api/anomalies?limit=100'),
  ]);
  state.device = (dev.data || []).find((d) => d.deviceId === DEVICE_ID) || null;
  state.live = [...meas.data].reverse();
  state.anomalies = anom.data;
  renderAll();
  renderAlerts();
}

let pollTimer = null;
function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => initialLoad().catch(() => {}), 3000);
}

function startStream() {
  const es = new EventSource('/api/stream');
  es.addEventListener('open', () => {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    initialLoad().catch(() => {});
  });
  es.addEventListener('measurement', (e) => pushMeasurement(JSON.parse(e.data)));
  es.addEventListener('anomaly', (e) => {
    state.anomalies.unshift(JSON.parse(e.data));
    state.anomalies = state.anomalies.slice(0, 200);
    renderAlerts();
  });
  es.addEventListener('device', (e) => {
    const d = JSON.parse(e.data);
    if (d.deviceId === DEVICE_ID) { state.device = d; renderDevice(); }
  });
  es.addEventListener('error', () => startPolling()); // el navegador reintenta solo
}

let savedTheme = 'dark';
try { savedTheme = localStorage.getItem('dwssr-theme') || 'dark'; } catch {}
applyTheme(savedTheme);

initialLoad().catch((e) => console.error(e));
loadRuns().catch(() => {});
renderDays().catch(() => {});
refreshHealth();
setInterval(refreshHealth, 5000);
setInterval(() => renderDays().catch(() => {}), 60000);
startStream();
