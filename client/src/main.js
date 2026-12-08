import './style.css';
import Chart from 'chart.js/auto';

const themeToggleBtn = document.getElementById('theme-toggle');
const refreshBtn = document.getElementById('refresh-btn');
const deviceBadge = document.getElementById('device-badge');
const deviceStatusText = document.getElementById('device-status-text');
const deviceNameLabel = document.getElementById('device-name-label');

const sseBadge = document.getElementById('sse-badge');
const sseStatusText = document.getElementById('sse-status-text');
const sourceBadge = document.getElementById('source-badge');
const replayBanner = document.getElementById('replay-banner');

const pumpOnBtn = document.getElementById('pump-on-btn');
const pumpOffBtn = document.getElementById('pump-off-btn');
const pumpStatusBadge = document.getElementById('pump-status-badge');
const pumpFeedback = document.getElementById('pump-feedback');
const pumpFlowChip = document.getElementById('pump-flow-chip');

const runSelect = document.getElementById('run-select');
const runMetaChip = document.getElementById('run-meta-chip');

const kpiCurrent = document.getElementById('kpi-current');
const kpiCurrentState = document.getElementById('kpi-current-state');
const kpiCurrentMeta = document.getElementById('kpi-current-meta');

const kpiVibration = document.getElementById('kpi-vibration');
const kpiVibrationState = document.getElementById('kpi-vibration-state');
const kpiVibrationMeta = document.getElementById('kpi-vibration-meta');

const kpiTemperature = document.getElementById('kpi-temperature');
const kpiTemperatureState = document.getElementById('kpi-temperature-state');
const kpiTemperatureMeta = document.getElementById('kpi-temperature-meta');

const chartCount = document.getElementById('chart-count');
const healthRing = document.getElementById('health-ring');
const healthPercent = document.getElementById('health-percent');
const healthSummary = document.getElementById('health-summary');

const daysGrid = document.getElementById('days-grid');
const cleanDaysChip = document.getElementById('clean-days-chip');
const alertsList = document.getElementById('alerts-list');
const alertsCount = document.getElementById('alerts-count');
const historyTbody = document.getElementById('history-tbody');
const historyCountChip = document.getElementById('history-count-chip');
const detectorSummaryChip = document.getElementById('detector-summary-chip');

let selectedRunId = '';
let currentMeasurements = [];
let currentAnomalies = [];
const knownRunIds = new Set();

// Límites de referencia visuales para etiquetas simples
const SAFE_LIMITS = {
  current: 2.2,
  vibration: 0.9,
  temperature: 42.0,
};

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('dwssr-theme', theme);
  themeToggleBtn.textContent = theme === 'dark' ? '☀️ Modo claro' : '🌙 Modo nocturno';
}

applyTheme(localStorage.getItem('dwssr-theme') || 'dark');

themeToggleBtn.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

// --- Control de la bomba (Encender / Apagar) ---
function updatePumpBadge(isOn, powerPct = null) {
  if (isOn) {
    const pctText = powerPct !== null ? ` (${powerPct}%)` : '';
    pumpStatusBadge.textContent = `Encendida${pctText}`;
    pumpStatusBadge.className =
      'rounded-full border border-emerald-500/50 bg-emerald-500/20 px-3 py-1 text-xs font-bold text-emerald-500';
  } else {
    pumpStatusBadge.textContent = 'Apagada';
    pumpStatusBadge.className =
      'rounded-full border border-rose-500/50 bg-rose-500/20 px-3 py-1 text-xs font-bold text-rose-500';
  }
}

async function sendPumpAction(action) {
  pumpOnBtn.disabled = true;
  pumpOffBtn.disabled = true;
  pumpFeedback.textContent = action === 'on' ? 'Enviando encendido...' : 'Enviando apagado...';

  try {
    const res = await fetch('/api/pump', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();

    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'No se pudo enviar la orden');
    }

    updatePumpBadge(action === 'on', data.power);
    pumpFeedback.textContent =
      action === 'on' ? 'Orden enviada: bomba encendida.' : 'Orden enviada: bomba apagada.';
  } catch (err) {
    pumpFeedback.textContent = `Error: ${err.message}`;
  } finally {
    pumpOnBtn.disabled = false;
    pumpOffBtn.disabled = false;
  }
}

pumpOnBtn.addEventListener('click', () => sendPumpAction('on'));
pumpOffBtn.addEventListener('click', () => sendPumpAction('off'));

// --- Gráfica con Chart.js (doble eje) ---
const ctx = document.getElementById('telemetryChart').getContext('2d');
const telemetryChart = new Chart(ctx, {
  type: 'line',
  data: {
    labels: [],
    datasets: [
      {
        label: 'Corriente (A)',
        data: [],
        borderColor: '#37ff8b',
        backgroundColor: 'rgba(55, 255, 139, 0.12)',
        tension: 0.3,
        fill: true,
        yAxisID: 'y',
      },
      {
        label: 'Vibración (g)',
        data: [],
        borderColor: '#38bdf8',
        backgroundColor: 'rgba(56, 189, 248, 0.1)',
        tension: 0.3,
        fill: false,
        yAxisID: 'y',
      },
      {
        label: 'Temperatura (°C)',
        data: [],
        borderColor: '#fb7185',
        backgroundColor: 'rgba(251, 113, 133, 0.1)',
        tension: 0.3,
        fill: false,
        yAxisID: 'y1',
      },
    ],
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: {
      legend: { labels: { color: '#8b9bb4' } },
    },
    scales: {
      x: {
        ticks: { color: '#8b9bb4', maxTicksLimit: 8 },
        grid: { color: 'rgba(139,155,180,0.1)' },
      },
      y: {
        type: 'linear',
        position: 'left',
        title: { display: true, text: 'A / g', color: '#8b9bb4' },
        ticks: { color: '#8b9bb4' },
        grid: { color: 'rgba(139,155,180,0.1)' },
      },
      y1: {
        type: 'linear',
        position: 'right',
        title: { display: true, text: '°C', color: '#fb7185' },
        ticks: { color: '#fb7185' },
        grid: { drawOnChartArea: false },
      },
    },
  },
});

function formatTime(iso) {
  if (!iso) return '--:--:--';
  return new Date(iso).toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatNum(value, decimals = 2) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(decimals) : null;
}

function getDateKey(dateInput) {
  const d = new Date(dateInput);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function translateVariableNames(vars = []) {
  const map = {
    current: 'corriente',
    vibration: 'vibración',
    temperature: 'temperatura',
    flow: 'flujo',
  };
  return vars.map((v) => map[v] || v);
}

function humanizeDetectorReason(result) {
  if (!result) return 'Esperando lectura...';
  if (result.label === 'warming_up') return 'Recopilando las primeras lecturas para calibrarse.';
  if (!result.isAnomaly) return 'Todas las lecturas se mantienen dentro de lo normal.';

  const affected = translateVariableNames(result.affectedVariables || []);
  if (affected.length > 0) {
    return `Se detectó un pico fuera de lo normal en: ${affected.join(', ')}.`;
  }

  const raw = String(result.reason || '');
  const found = [];
  if (raw.includes('current')) found.push('corriente');
  if (raw.includes('vibration')) found.push('vibración');
  if (raw.includes('temperature')) found.push('temperatura');
  if (found.length > 0) {
    return `Valores elevados en: ${found.join(', ')}.`;
  }
  return 'Comportamiento fuera de lo habitual en el motor.';
}

function updateDeviceStatus(status) {
  const isOnline = status === 'online';
  deviceBadge.className = `status-pill ${isOnline ? 'online' : 'offline'}`;
  deviceStatusText.textContent = isOnline ? 'Online' : 'Offline';
}

function updateSourceBadge(source) {
  const src = source || 'simulator';
  const labels = {
    esp32: 'ESP32 físico',
    hardware: 'ESP32 físico',
    simulator: 'Simulador',
    recorded: 'Grabación',
  };
  sourceBadge.textContent = `Origen: ${labels[src] || src}`;

  if (src === 'recorded') {
    replayBanner.classList.remove('hidden');
    sourceBadge.className =
      'inline-flex items-center rounded-full border border-amber-400/60 bg-amber-500/20 px-3 py-1 text-xs font-semibold text-amber-500';
  } else if (src === 'hardware' || src === 'esp32') {
    replayBanner.classList.add('hidden');
    sourceBadge.className =
      'inline-flex items-center rounded-full border border-emerald-500/60 bg-emerald-500/20 px-3 py-1 text-xs font-semibold text-emerald-500';
  } else {
    replayBanner.classList.add('hidden');
    sourceBadge.className =
      'inline-flex items-center rounded-full border border-indigo-400/50 bg-indigo-500/15 px-3 py-1 text-xs font-semibold text-indigo-400';
  }
}

function updateKpiCard(valueEl, stateEl, metaEl, rawVal, unit, limit, timeStr) {
  const numStr = formatNum(rawVal, 2);
  if (numStr === null) {
    valueEl.textContent = `-- ${unit}`;
    stateEl.textContent = 'Sin dato';
    stateEl.className = 'chip';
    metaEl.textContent = `Última lectura: ${timeStr}`;
    return;
  }

  const isHigh = Number(rawVal) > limit;
  valueEl.textContent = `${numStr} ${unit}`;

  if (isHigh) {
    stateEl.textContent = 'Alto';
    stateEl.className = 'rounded-full px-2.5 py-0.5 text-xs font-bold bg-rose-500/20 text-rose-500 border border-rose-500/40';
    metaEl.textContent = `Por arriba de lo normal (${limit} ${unit}) · ${timeStr}`;
  } else {
    stateEl.textContent = 'Normal';
    stateEl.className = 'rounded-full px-2.5 py-0.5 text-xs font-bold bg-emerald-500/20 text-emerald-500 border border-emerald-500/40';
    metaEl.textContent = `Dentro de lo normal · ${timeStr}`;
  }
}

function renderDetectorCard(prefix, result) {
  const badge = document.getElementById(`det-${prefix}-badge`);
  const statusEl = document.getElementById(`det-${prefix}-status`);
  const reasonEl = document.getElementById(`det-${prefix}-reason`);
  if (!result || !badge) return;

  if (result.isAnomaly) {
    badge.textContent = 'ALERTA';
    badge.className = 'rounded-full px-2.5 py-0.5 text-xs font-bold bg-rose-500/20 text-rose-500 border border-rose-500/40';
    statusEl.textContent = 'Pico detectado';
  } else if (result.label === 'warming_up') {
    badge.textContent = 'CALIBRANDO';
    badge.className = 'rounded-full px-2.5 py-0.5 text-xs font-bold bg-amber-500/20 text-amber-500';
    statusEl.textContent = 'Aprendiendo base';
  } else {
    badge.textContent = 'NORMAL';
    badge.className = 'rounded-full px-2.5 py-0.5 text-xs font-bold bg-emerald-500/20 text-emerald-500';
    statusEl.textContent = 'Todo estable';
  }

  reasonEl.textContent = humanizeDetectorReason(result);
  reasonEl.title = result.reason || '';
}

function renderDetectorComparison(comparison) {
  if (!comparison) return;
  renderDetectorCard('threshold', comparison.threshold);
  renderDetectorCard('mad', comparison.mad_window);
  renderDetectorCard('ewma', comparison.ewma);

  const list = [comparison.threshold, comparison.mad_window, comparison.ewma].filter(Boolean);
  const alertsCountNow = list.filter((r) => r.isAnomaly).length;

  if (alertsCountNow > 0) {
    detectorSummaryChip.textContent = `⚠️ Alerta (${alertsCountNow} de ${list.length} detectores)`;
    detectorSummaryChip.className =
      'rounded-full px-3 py-1 text-xs font-bold bg-rose-500/20 text-rose-500 border border-rose-500/40';
  } else {
    detectorSummaryChip.textContent = '✅ Motor funcionando normal';
    detectorSummaryChip.className =
      'rounded-full px-3 py-1 text-xs font-bold bg-emerald-500/20 text-emerald-500 border border-emerald-500/40';
  }
}

function renderDaysHeatmap(measurements, anomalies) {
  const daysWithData = new Set(measurements.map((m) => getDateKey(m.timestamp)));
  const anomaliesByDay = new Map();

  for (const a of anomalies) {
    const key = getDateKey(a.timestamp);
    const prev = anomaliesByDay.get(key) || { count: 0, critical: 0 };
    prev.count += 1;
    if (a.result?.severity === 'critical') prev.critical += 1;
    anomaliesByDay.set(key, prev);
  }

  const today = new Date();
  let cleanDays = 0;
  daysGrid.innerHTML = '';

  for (let i = 27; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = getDateKey(d);
    const cell = document.createElement('div');
    cell.className = 'day-cell';
    cell.textContent = d.getDate();

    const anom = anomaliesByDay.get(key);
    if (anom) {
      cell.classList.add(anom.critical > 0 ? 'crit' : 'warn');
      cell.title = `${key}: ${anom.count} alerta(s)`;
    } else if (daysWithData.has(key)) {
      cell.classList.add('ok');
      cleanDays += 1;
      cell.title = `${key}: Sin problemas`;
    } else {
      cell.title = `${key}: Sin registros`;
    }

    daysGrid.appendChild(cell);
  }

  cleanDaysChip.textContent = `${cleanDays} días limpios`;
}

function renderAlerts(anomalies) {
  alertsCount.textContent = `${anomalies.length} eventos`;

  if (!anomalies.length) {
    alertsList.innerHTML = '<li class="empty-state">Sin alertas registradas en esta vista.</li>';
    return;
  }

  alertsList.innerHTML = anomalies
    .slice(0, 10)
    .map((a) => {
      const sev = a.result?.severity || 'critical';
      const vars = translateVariableNames(a.result?.affectedVariables || []).join(', ');
      const label = vars ? `Pico en ${vars}` : 'Lectura fuera de lo normal';
      return `
        <li class="alert-item ${sev}">
          <div class="alert-top">
            <span>⚠️ ${label}</span>
            <span>${formatTime(a.timestamp)}</span>
          </div>
          <div class="alert-reason">${humanizeDetectorReason({ ...a.result, isAnomaly: true })}</div>
        </li>
      `;
    })
    .join('');
}

function renderHistoryTable(measurements) {
  const rows = measurements.slice(0, 15);
  historyCountChip.textContent = `Últimas ${rows.length} lecturas`;

  if (!rows.length) {
    historyTbody.innerHTML = '<tr><td colspan="6" class="py-4 text-center opacity-70">Sin lecturas en esta corrida.</td></tr>';
    return;
  }

  const sourceLabels = {
    esp32: 'ESP32',
    hardware: 'ESP32',
    simulator: 'Simulador',
    recorded: 'Grabación',
  };

  historyTbody.innerHTML = rows
    .map((m) => {
      const isAnom = Boolean(m.analysis?.isAnomaly);
      const statusHtml = isAnom
        ? '<span class="rounded-full bg-rose-500/20 px-2 py-0.5 font-semibold text-rose-500">Alerta</span>'
        : '<span class="rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-500">Normal</span>';

      const cur = formatNum(m.readings?.current) ?? '--';
      const vib = formatNum(m.readings?.vibration) ?? '--';
      const tmp = formatNum(m.readings?.temperature) ?? '--';

      return `
        <tr class="hover:bg-slate-500/10">
          <td class="py-2 pr-3 font-mono">${formatTime(m.timestamp)}</td>
          <td class="py-2 pr-3 font-semibold">${cur} A</td>
          <td class="py-2 pr-3 font-semibold">${vib} g</td>
          <td class="py-2 pr-3 font-semibold">${tmp} °C</td>
          <td class="py-2 pr-3">${statusHtml}</td>
          <td class="py-2 opacity-80">${sourceLabels[m.source] || m.source || 'Simulador'}</td>
        </tr>
      `;
    })
    .join('');
}

function renderMeasurementsUI() {
  if (currentMeasurements.length > 0) {
    const latest = currentMeasurements[0];
    const timeStr = formatTime(latest.timestamp);

    if (latest.deviceId) {
      deviceNameLabel.textContent = latest.deviceId;
    }

    updateSourceBadge(latest.source);

    updateKpiCard(
      kpiCurrent,
      kpiCurrentState,
      kpiCurrentMeta,
      latest.readings?.current,
      'A',
      SAFE_LIMITS.current,
      timeStr
    );

    updateKpiCard(
      kpiVibration,
      kpiVibrationState,
      kpiVibrationMeta,
      latest.readings?.vibration,
      'g',
      SAFE_LIMITS.vibration,
      timeStr
    );

    updateKpiCard(
      kpiTemperature,
      kpiTemperatureState,
      kpiTemperatureMeta,
      latest.readings?.temperature,
      '°C',
      SAFE_LIMITS.temperature,
      timeStr
    );

    // Si el ESP32 envía flujo o potencia PWM, lo mostramos en la barra de control
    const flowStr = formatNum(latest.readings?.flow, 2);
    if (flowStr !== null) {
      pumpFlowChip.textContent = `Flujo: ${flowStr} L/min`;
      pumpFlowChip.classList.remove('hidden');
    }
    if (typeof latest.readings?.pwm === 'number') {
      updatePumpBadge(latest.readings.pwm > 0, latest.readings.pwm);
    }

    const validForChart = [...currentMeasurements]
      .reverse()
      .filter((m) => Number.isFinite(Number(m.readings?.current)));

    chartCount.textContent = `${validForChart.length} muestras`;
    telemetryChart.data.labels = validForChart.map((m) => formatTime(m.timestamp));
    telemetryChart.data.datasets[0].data = validForChart.map((m) => Number(m.readings.current));
    telemetryChart.data.datasets[1].data = validForChart.map((m) => Number(m.readings.vibration));
    telemetryChart.data.datasets[2].data = validForChart.map((m) => Number(m.readings.temperature));
    telemetryChart.update();

    const normalCount = currentMeasurements.filter((m) => !m.analysis?.isAnomaly).length;
    const pct = Math.round((normalCount / currentMeasurements.length) * 100);
    const circumference = 2 * Math.PI * 48;
    healthRing.style.strokeDashoffset = circumference - (pct / 100) * circumference;
    healthPercent.textContent = `${pct}%`;
    healthSummary.textContent = `${normalCount} de ${currentMeasurements.length} lecturas recientes normales`;
  }

  renderDaysHeatmap(currentMeasurements, currentAnomalies);
  renderAlerts(currentAnomalies);
  renderHistoryTable(currentMeasurements);
}

async function loadRunsList() {
  try {
    const res = await fetch('/api/runs');
    const json = await res.json();
    const runs = json.data || [];

    const prevValue = selectedRunId;
    runSelect.innerHTML = '<option value="">🟢 En vivo (últimas 40 lecturas)</option>';
    knownRunIds.clear();

    for (const r of runs) {
      knownRunIds.add(r.runId);
      const opt = document.createElement('option');
      opt.value = r.runId;
      opt.textContent = `${r.runId} (${r.totalReadings} lecturas · ${r.anomaliesCount} alertas)`;
      runSelect.appendChild(opt);
    }

    runSelect.value = prevValue;
  } catch (err) {
    console.error('Error al cargar historial:', err);
  }
}

async function fetchDashboardData() {
  try {
    const runQuery = selectedRunId ? `&runId=${encodeURIComponent(selectedRunId)}` : '';
    const measLimit = selectedRunId ? 200 : 40;

    const [devRes, measRes, anomRes, compRes] = await Promise.all([
      fetch('/api/devices'),
      fetch(`/api/measurements?limit=${measLimit}${runQuery}`),
      fetch(`/api/anomalies?limit=50${runQuery}`),
      fetch('/api/detection/comparison'),
    ]);

    const [devJson, measJson, anomJson, compJson] = await Promise.all([
      devRes.json(),
      measRes.json(),
      anomRes.json(),
      compRes.json(),
    ]);

    const device = (devJson.data || [])[0];
    if (device) updateDeviceStatus(device.status);

    const compSnapshot = (compJson.data || [])[0];
    if (compSnapshot?.comparison) {
      renderDetectorComparison(compSnapshot.comparison);
    }

    currentMeasurements = measJson.data || [];
    currentAnomalies = anomJson.data || [];
    runMetaChip.textContent = selectedRunId ? `Historial: ${selectedRunId}` : 'En vivo';

    renderMeasurementsUI();
  } catch (err) {
    console.error('Error al actualizar el panel:', err);
  }
}

function connectSSE() {
  const source = new EventSource('/api/telemetry/stream');

  source.addEventListener('connected', (event) => {
    sseStatusText.textContent = 'En vivo';
    sseBadge.className =
      'inline-flex items-center gap-1.5 rounded-full border border-emerald-500/50 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-500';

    const payload = JSON.parse(event.data);
    const dev = (payload.devices || [])[0];
    if (dev) updateDeviceStatus(dev.status);

    const comp = (payload.comparisons || [])[0];
    if (comp?.comparison) {
      renderDetectorComparison(comp.comparison);
    }
  });

  source.addEventListener('status', (event) => {
    const data = JSON.parse(event.data);
    updateDeviceStatus(data.status);
    if (data.source) updateSourceBadge(data.source);
  });

  source.addEventListener('telemetry', (event) => {
    const { measurement, anomalyEvent, comparison } = JSON.parse(event.data);

    if (comparison) {
      renderDetectorComparison(comparison);
    }

    if (measurement?.runId && !knownRunIds.has(measurement.runId)) {
      loadRunsList();
    }

    // Respaldo automático si una trama llegara sin lecturas numéricas
    if (!Number.isFinite(Number(measurement?.readings?.current))) {
      fetchDashboardData();
      return;
    }

    if (!selectedRunId || selectedRunId === measurement.runId) {
      currentMeasurements = [measurement, ...currentMeasurements].slice(0, selectedRunId ? 200 : 40);
      if (anomalyEvent) {
        currentAnomalies = [anomalyEvent, ...currentAnomalies].slice(0, 50);
      }
      renderMeasurementsUI();
    }
  });

  source.onerror = () => {
    sseStatusText.textContent = 'Reconectando...';
    sseBadge.className =
      'inline-flex items-center gap-1.5 rounded-full border border-amber-500/50 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-500';
  };
}

runSelect.addEventListener('change', () => {
  selectedRunId = runSelect.value;
  fetchDashboardData();
});

refreshBtn.addEventListener('click', () => {
  loadRunsList();
  fetchDashboardData();
});

loadRunsList();
fetchDashboardData();
connectSSE();

const resetViewBtn = document.getElementById("btn-reset-view");
if (resetViewBtn) {
  resetViewBtn.addEventListener("click", () => {
    currentMeasurements = [];
    currentAnomalies = [];
    renderMeasurementsUI();
    renderAlerts([]);
    renderHistoryTable([]);
    if (pumpFeedback) pumpFeedback.textContent = "Vista reiniciada desde cero.";
  });
}
