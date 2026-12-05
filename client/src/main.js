
import './style.css';
import Chart from 'chart.js/auto';

const themeToggleBtn = document.getElementById('theme-toggle');
const refreshBtn = document.getElementById('refresh-btn');
const deviceBadge = document.getElementById('device-badge');
const deviceStatusText = document.getElementById('device-status-text');

const sseBadge = document.getElementById('sse-badge');
const sseStatusText = document.getElementById('sse-status-text');
const sourceBadge = document.getElementById('source-badge');
const replayBanner = document.getElementById('replay-banner');

const runSelect = document.getElementById('run-select');
const runMetaChip = document.getElementById('run-meta-chip');

const kpiCurrent = document.getElementById('kpi-current');
const kpiCurrentMeta = document.getElementById('kpi-current-meta');
const kpiVibration = document.getElementById('kpi-vibration');
const kpiVibrationMeta = document.getElementById('kpi-vibration-meta');
const kpiTemperature = document.getElementById('kpi-temperature');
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
const detectorActiveChip = document.getElementById('detector-active-chip');

let selectedRunId = '';
let currentMeasurements = [];
let currentAnomalies = [];
const knownRunIds = new Set();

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
  return new Date(iso).toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getDateKey(dateInput) {
  const d = new Date(dateInput);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function updateDeviceStatus(status) {
  const isOnline = status === 'online';
  deviceBadge.className = `status-pill ${isOnline ? 'online' : 'offline'}`;
  deviceStatusText.textContent = isOnline ? 'Online' : 'Offline';
}

function updateSourceBadge(source) {
  const src = source || 'simulator';
  const labels = {
    hardware: 'Hardware físico',
    simulator: 'Simulador',
    recorded: 'Reproducción grabada',
  };
  sourceBadge.textContent = `Origen: ${labels[src] || src}`;

  if (src === 'recorded') {
    replayBanner.classList.remove('hidden');
    sourceBadge.className =
      'inline-flex items-center rounded-full border border-amber-400/60 bg-amber-500/20 px-3 py-1 text-xs font-semibold text-amber-200';
  } else if (src === 'hardware') {
    replayBanner.classList.add('hidden');
    sourceBadge.className =
      'inline-flex items-center rounded-full border border-emerald-400/60 bg-emerald-500/20 px-3 py-1 text-xs font-semibold text-emerald-200';
  } else {
    replayBanner.classList.add('hidden');
    sourceBadge.className =
      'inline-flex items-center rounded-full border border-indigo-400/50 bg-indigo-500/15 px-3 py-1 text-xs font-semibold text-indigo-200';
  }
}

function renderDetectorCard(prefix, result) {
  const badge = document.getElementById(`det-${prefix}-badge`);
  const scoreEl = document.getElementById(`det-${prefix}-score`);
  const reasonEl = document.getElementById(`det-${prefix}-reason`);
  if (!result || !badge) return;

  if (result.isAnomaly) {
    badge.textContent = 'ANOMALÍA';
    badge.className = 'rounded-full px-2 py-0.5 text-xs font-semibold bg-rose-500/25 text-rose-300 border border-rose-500/40';
  } else if (result.label === 'warming_up') {
    badge.textContent = 'CALENTANDO';
    badge.className = 'rounded-full px-2 py-0.5 text-xs font-semibold bg-amber-500/20 text-amber-300';
  } else {
    badge.textContent = 'NORMAL';
    badge.className = 'rounded-full px-2 py-0.5 text-xs font-semibold bg-emerald-500/20 text-emerald-300';
  }

  scoreEl.textContent = `Score: ${result.score ?? 0}`;
  reasonEl.textContent = result.reason || 'Sin observaciones';
  reasonEl.title = result.reason || '';
}

function renderDetectorComparison(comparison, primaryAlgorithm) {
  if (!comparison) return;
  if (primaryAlgorithm) {
    detectorActiveChip.textContent = `Principal: ${primaryAlgorithm}`;
  }
  renderDetectorCard('threshold', comparison.threshold);
  renderDetectorCard('mad', comparison.mad_window);
  renderDetectorCard('ewma', comparison.ewma);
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
      cell.title = `${key}: ${anom.count} anomalía(s) detectada(s)`;
    } else if (daysWithData.has(key)) {
      cell.classList.add('ok');
      cleanDays += 1;
      cell.title = `${key}: Operación sin problemas`;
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
    alertsList.innerHTML = '<li class="empty-state">Sin anomalías registradas en esta vista.</li>';
    return;
  }

  alertsList.innerHTML = anomalies
    .slice(0, 12)
    .map((a) => {
      const sev = a.result?.severity || 'critical';
      const score = a.result?.score ?? '--';
      const algo = a.algorithm || 'detector';
      const vars = (a.result?.affectedVariables || []).join(', ');
      return `
        <li class="alert-item ${sev}">
          <div class="alert-top">
            <span>${a.deviceId} · ${algo} (score: ${score})</span>
            <span>${formatTime(a.timestamp)}</span>
          </div>
          <div class="alert-reason">${vars ? `Variables: ${vars} — ` : ''}${a.result?.reason || ''}</div>
        </li>
      `;
    })
    .join('');
}

function renderHistoryTable(measurements) {
  const rows = measurements.slice(0, 15);
  historyCountChip.textContent = `Mostrando ${rows.length} de ${measurements.length} lecturas`;

  if (!rows.length) {
    historyTbody.innerHTML = '<tr><td colspan="9" class="py-4 text-center opacity-70">Sin lecturas en esta corrida.</td></tr>';
    return;
  }

  historyTbody.innerHTML = rows
    .map((m) => {
      const isAnom = Boolean(m.analysis?.isAnomaly);
      const statusHtml = isAnom
        ? '<span class="rounded-full bg-rose-500/20 px-2 py-0.5 font-semibold text-rose-300">Anomalía</span>'
        : '<span class="rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">Normal</span>';

      return `
        <tr class="hover:bg-slate-800/30">
          <td class="py-2 pr-3 font-mono">${formatTime(m.timestamp)}</td>
          <td class="py-2 pr-3 font-mono opacity-80">${m.runId || '--'}</td>
          <td class="py-2 pr-3">${m.readings.current} ${m.units?.current || 'A'}</td>
          <td class="py-2 pr-3">${m.readings.vibration} ${m.units?.vibration || 'g'}</td>
          <td class="py-2 pr-3">${m.readings.temperature} °${m.units?.temperature || 'C'}</td>
          <td class="py-2 pr-3 font-mono">${m.analysis?.algorithm || '--'}</td>
          <td class="py-2 pr-3 font-mono">${m.analysis?.score ?? 0}</td>
          <td class="py-2 pr-3">${statusHtml}</td>
          <td class="py-2 opacity-80">${m.source || 'simulator'}</td>
        </tr>
      `;
    })
    .join('');
}

function renderMeasurementsUI() {
  if (currentMeasurements.length > 0) {
    const latest = currentMeasurements[0];
    const timeStr = formatTime(latest.timestamp);

    updateSourceBadge(latest.source);

    kpiCurrent.textContent = `${latest.readings.current} A`;
    kpiCurrentMeta.textContent = `Última lectura: ${timeStr}`;

    kpiVibration.textContent = `${latest.readings.vibration} g`;
    kpiVibrationMeta.textContent = `Última lectura: ${timeStr}`;

    kpiTemperature.textContent = `${latest.readings.temperature} °C`;
    kpiTemperatureMeta.textContent = `Última lectura: ${timeStr}`;

    const ordered = [...currentMeasurements].reverse();
    chartCount.textContent = `${ordered.length} muestras`;
    telemetryChart.data.labels = ordered.map((m) => formatTime(m.timestamp));
    telemetryChart.data.datasets[0].data = ordered.map((m) => m.readings.current);
    telemetryChart.data.datasets[1].data = ordered.map((m) => m.readings.vibration);
    telemetryChart.data.datasets[2].data = ordered.map((m) => m.readings.temperature);
    telemetryChart.update();

    const normalCount = currentMeasurements.filter((m) => !m.analysis?.isAnomaly).length;
    const pct = Math.round((normalCount / currentMeasurements.length) * 100);
    const circumference = 2 * Math.PI * 48;
    healthRing.style.strokeDashoffset = circumference - (pct / 100) * circumference;
    healthPercent.textContent = `${pct}%`;
    healthSummary.textContent = `${normalCount} de ${currentMeasurements.length} lecturas normales`;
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
      opt.textContent = `${r.runId} · ${r.source} (${r.totalReadings} lect. / ${r.anomaliesCount} anom.)`;
      runSelect.appendChild(opt);
    }

    runSelect.value = prevValue;
  } catch (err) {
    console.error('Error al cargar corridas históricas:', err);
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
      renderDetectorComparison(compSnapshot.comparison, compSnapshot.primary?.algorithm);
    }

    currentMeasurements = measJson.data || [];
    currentAnomalies = anomJson.data || [];
    runMetaChip.textContent = selectedRunId ? `Historial: ${selectedRunId}` : 'Modo en vivo (SSE)';

    renderMeasurementsUI();
  } catch (err) {
    console.error('Error al actualizar el dashboard:', err);
  }
}

function connectSSE() {
  const source = new EventSource('/api/telemetry/stream');

  source.addEventListener('connected', (event) => {
    sseStatusText.textContent = 'SSE en vivo';
    sseBadge.className =
      'inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300';

    const payload = JSON.parse(event.data);
    const dev = (payload.devices || [])[0];
    if (dev) updateDeviceStatus(dev.status);

    const comp = (payload.comparisons || [])[0];
    if (comp?.comparison) {
      renderDetectorComparison(comp.comparison, comp.primary?.algorithm);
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
      renderDetectorComparison(comparison, measurement?.analysis?.algorithm);
    }

    if (measurement?.runId && !knownRunIds.has(measurement.runId)) {
      loadRunsList();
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
    sseStatusText.textContent = 'SSE reconectando...';
    sseBadge.className =
      'inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300';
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
