import './style.css';
import Chart from 'chart.js/auto';

const themeToggleBtn = document.getElementById('theme-toggle');
const refreshBtn = document.getElementById('refresh-btn');
const deviceBadge = document.getElementById('device-badge');
const deviceStatusText = document.getElementById('device-status-text');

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

// --- Tema oscuro / claro ---
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('dwssr-theme', theme);
  themeToggleBtn.textContent = theme === 'dark' ? '☀️ Modo claro' : '🌙 Modo nocturno';
}

const savedTheme = localStorage.getItem('dwssr-theme') || 'dark';
applyTheme(savedTheme);

themeToggleBtn.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

// --- Gráfica con Chart.js (doble eje: A/g a la izquierda, °C a la derecha) ---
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
      legend: {
        labels: { color: '#8b9bb4' },
      },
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
    alertsList.innerHTML = '<li class="empty-state">Sin anomalías registradas todavía.</li>';
    return;
  }

  alertsList.innerHTML = anomalies
    .slice(0, 10)
    .map((a) => {
      const sev = a.result?.severity || 'critical';
      const score = a.result?.score ?? '--';
      const vars = (a.result?.affectedVariables || []).join(', ');
      return `
        <li class="alert-item ${sev}">
          <div class="alert-top">
            <span>${a.deviceId} · Z-score: ${score}</span>
            <span>${formatTime(a.timestamp)}</span>
          </div>
          <div class="alert-reason">${vars ? `Variables: ${vars} — ` : ''}${a.result?.reason || ''}</div>
        </li>
      `;
    })
    .join('');
}

async function fetchDashboardData() {
  try {
    const [devRes, measRes, anomRes] = await Promise.all([
      fetch('/api/devices'),
      fetch('/api/measurements?limit=40'),
      fetch('/api/anomalies?limit=30'),
    ]);

    const devJson = await devRes.json();
    const measJson = await measRes.json();
    const anomJson = await anomRes.json();

    const device = (devJson.data || [])[0];
    const isOnline = device?.status === 'online';
    deviceBadge.className = `status-pill ${isOnline ? 'online' : 'offline'}`;
    deviceStatusText.textContent = isOnline ? 'Online' : 'Offline';

    const measurements = measJson.data || [];
    const anomalies = anomJson.data || [];

    if (measurements.length > 0) {
      const latest = measurements[0];
      const timeStr = formatTime(latest.timestamp);

      kpiCurrent.textContent = `${latest.readings.current} A`;
      kpiCurrentMeta.textContent = `Última lectura: ${timeStr}`;

      kpiVibration.textContent = `${latest.readings.vibration} g`;
      kpiVibrationMeta.textContent = `Última lectura: ${timeStr}`;

      kpiTemperature.textContent = `${latest.readings.temperature} °C`;
      kpiTemperatureMeta.textContent = `Última lectura: ${timeStr}`;

      const ordered = [...measurements].reverse();
      chartCount.textContent = `${ordered.length} muestras`;
      telemetryChart.data.labels = ordered.map((m) => formatTime(m.timestamp));
      telemetryChart.data.datasets[0].data = ordered.map((m) => m.readings.current);
      telemetryChart.data.datasets[1].data = ordered.map((m) => m.readings.vibration);
      telemetryChart.data.datasets[2].data = ordered.map((m) => m.readings.temperature);
      telemetryChart.update();

      const normalCount = measurements.filter((m) => !m.analysis?.isAnomaly).length;
      const pct = Math.round((normalCount / measurements.length) * 100);
      const circumference = 2 * Math.PI * 48;
      healthRing.style.strokeDashoffset = circumference - (pct / 100) * circumference;
      healthPercent.textContent = `${pct}%`;
      healthSummary.textContent = `${normalCount} de ${measurements.length} lecturas recientes normales`;
    }

    renderDaysHeatmap(measurements, anomalies);
    renderAlerts(anomalies);
  } catch (err) {
    console.error('Error al actualizar el dashboard:', err);
  }
}

refreshBtn.addEventListener('click', fetchDashboardData);
fetchDashboardData();
setInterval(fetchDashboardData, 2000);