import Measurement from './measurement.model.js';
import AnomalyEvent from './anomalyEvent.model.js';
import { runDetectors } from '../detection/index.js';
import { normalizeTelemetryPayload, normalizeStatusPayload } from './telemetry.validation.js';
import { broadcast } from '../../realtime/sse.js';

// Si un dispositivo "online" no manda datos en este tiempo, se marca "sin datos".
const STALE_AFTER_MS = Number(process.env.DEVICE_STALE_MS) || 10000;
const HISTORY_FOR_DETECTION = 120;

const deviceStatusMap = new Map();
const ingestStats = { accepted: 0, discarded: 0, lastError: null, lastErrorAt: null };

export { normalizeTelemetryPayload as validateTelemetryPayload };

function touchDevice(deviceId, patch) {
  const prev = deviceStatusMap.get(deviceId) || { deviceId, status: 'unknown' };
  const next = { ...prev, ...patch };
  deviceStatusMap.set(deviceId, next);
  broadcast('device', next);
  return next;
}

export function recordDiscarded(topic, error) {
  ingestStats.discarded += 1;
  ingestStats.lastError = `${topic}: ${error.message}`;
  ingestStats.lastErrorAt = new Date().toISOString();
}

export function getIngestStats() {
  return { ...ingestStats };
}

export async function saveTelemetryReading(payload) {
  const data = normalizeTelemetryPayload(payload);

  // Historial reciente de la misma corrida para la línea base de los detectores
  const history = await Measurement.find({ deviceId: data.deviceId, runId: data.runId })
    .sort({ timestamp: -1 })
    .limit(HISTORY_FOR_DETECTION)
    .select({ readings: 1, pumpPower: 1, detectors: 1 })
    .lean();

  const { results, primary } = runDetectors(data.readings, history, { pumpPower: data.pumpPower });

  const measurement = await Measurement.create({
    ...data,
    analysis: {
      algorithm: primary.algorithm,
      config: primary.config,
      isAnomaly: primary.isAnomaly,
      score: primary.score,
      label: primary.isAnomaly ? (primary.severity === 'warning' ? 'warning' : 'anomaly') : 'normal',
    },
    detectors: results,
  });

  // Un evento por cada detector que levantó alerta (para poder compararlos)
  const flagged = results.filter((r) => r.isAnomaly);
  const events = flagged.length
    ? await AnomalyEvent.insertMany(
        flagged.map((r) => ({
          deviceId: data.deviceId,
          runId: data.runId,
          timestamp: data.timestamp,
          measurementId: measurement._id,
          readings: data.readings,
          units: data.units,
          source: data.source,
          algorithm: r.algorithm,
          algorithmConfig: r.config,
          result: {
            severity: r.severity || 'critical',
            score: r.score,
            affectedVariables: r.affectedVariables,
            reason: r.reason,
          },
          experimentalLabel: data.condition,
        }))
      )
    : [];

  ingestStats.accepted += 1;
  touchDevice(data.deviceId, {
    status: 'online',
    source: data.source,
    lastSeen: new Date().toISOString(),
    runId: data.runId,
    condition: data.condition,
    pumpPower: data.pumpPower,
  });

  const plain = measurement.toObject({ flattenMaps: true });
  broadcast('measurement', plain);
  for (const ev of events) broadcast('anomaly', ev.toObject({ flattenMaps: true }));

  if (primary.isAnomaly) {
    console.warn(`🚨 ANOMALÍA [${primary.algorithm}/${primary.severity}] ${data.deviceId} | ${primary.reason}`);
  }

  return { measurement: plain, results };
}

export function updateDeviceStatus(deviceIdFromTopic, payload) {
  const s = normalizeStatusPayload(payload, deviceIdFromTopic);
  return touchDevice(s.deviceId, {
    status: s.status,
    source: s.source,
    ...(s.pumpPower !== undefined ? { pumpPower: s.pumpPower } : {}),
    ...(s.runId ? { runId: s.runId } : {}),
    statusAt: s.timestamp,
    lastSeen: s.status === 'online' ? new Date().toISOString() : deviceStatusMap.get(s.deviceId)?.lastSeen,
  });
}

export function startDeviceWatchdog() {
  return setInterval(() => {
    const now = Date.now();
    for (const dev of deviceStatusMap.values()) {
      if (dev.status === 'online' && dev.lastSeen && now - Date.parse(dev.lastSeen) > STALE_AFTER_MS) {
        touchDevice(dev.deviceId, { status: 'stale' });
      }
    }
  }, 2000);
}

export function getDevicesStatus() {
  return Array.from(deviceStatusMap.values());
}

// ---------- Consultas históricas ----------

function buildFilter({ deviceId, runId, from, to, source, condition }) {
  const filter = {};
  if (deviceId) filter.deviceId = deviceId;
  if (runId) filter.runId = runId;
  if (source) filter.source = source;
  if (condition) filter.condition = condition;
  if (from || to) {
    filter.timestamp = {};
    if (from) filter.timestamp.$gte = new Date(from);
    if (to) filter.timestamp.$lte = new Date(to);
  }
  return filter;
}

export async function getLatestMeasurements(limit = 20, query = {}) {
  const docs = await Measurement.find(buildFilter(query))
    .sort({ timestamp: query.order === 'asc' ? 1 : -1 })
    .limit(Math.min(Number(limit) || 20, 5000))
    .lean();
  return docs;
}

export async function getLatestAnomalies(limit = 20, query = {}) {
  const filter = buildFilter(query);
  if (query.algorithm) filter.algorithm = query.algorithm;
  return AnomalyEvent.find(filter)
    .sort({ timestamp: -1 })
    .limit(Math.min(Number(limit) || 20, 2000))
    .lean();
}

export async function getRunsSummary() {
  return Measurement.aggregate([
    {
      $group: {
        _id: '$runId',
        deviceId: { $first: '$deviceId' },
        sources: { $addToSet: '$source' },
        conditions: { $addToSet: '$condition' },
        samples: { $sum: 1 },
        start: { $min: '$timestamp' },
        end: { $max: '$timestamp' },
        primaryAnomalies: { $sum: { $cond: ['$analysis.isAnomaly', 1, 0] } },
      },
    },
    { $sort: { end: -1 } },
    { $limit: 200 },
  ]);
}
