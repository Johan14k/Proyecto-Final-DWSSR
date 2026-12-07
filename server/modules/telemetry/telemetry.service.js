import { EventEmitter } from 'events';
import Measurement from './measurement.model.js';
import AnomalyEvent from './anomalyEvent.model.js';
import { analyzeTelemetry } from '../detection/index.js';

export const telemetryEvents = new EventEmitter();

const deviceStatusMap = new Map();
const latestComparisonMap = new Map();

export function validateTelemetryPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('El mensaje de telemetría no es un objeto JSON válido');
  }

  const { deviceId, runId, readings } = payload;

  if (!deviceId || typeof deviceId !== 'string') {
    throw new Error('Falta el campo obligatorio deviceId');
  }

  if (!runId || typeof runId !== 'string') {
    throw new Error('Falta el campo obligatorio runId');
  }

  if (!readings || typeof readings !== 'object') {
    throw new Error('Falta el objeto readings con las mediciones');
  }

  const requiredVars = ['current', 'vibration', 'temperature'];
  for (const key of requiredVars) {
    if (typeof readings[key] !== 'number' || Number.isNaN(readings[key])) {
      throw new Error(`La lectura "${key}" debe ser un número válido`);
    }
  }
}

function normalizePumpOffAnalysis(analysisObj) {
  if (!analysisObj || typeof analysisObj !== 'object') return analysisObj;
  return {
    ...analysisObj,
    isAnomaly: false,
    score: 0,
    label: 'normal',
    severity: 'normal',
    affectedVariables: [],
    reason: 'Bomba apagada en reposo',
  };
}

export async function saveTelemetryReading(payload) {
  validateTelemetryPayload(payload);

  const timestamp = payload.timestamp ? new Date(payload.timestamp) : new Date();
  const readings = {
    current: payload.readings.current,
    vibration: payload.readings.vibration,
    temperature: payload.readings.temperature,
  };
  const units = {
    current: payload.units?.current || 'A',
    vibration: payload.units?.vibration || 'g',
    temperature: payload.units?.temperature || 'C',
  };
  const source = payload.meta?.source || 'simulator';

  const rawAnalysis = analyzeTelemetry(payload.deviceId, readings);
  let primary = rawAnalysis.primary;
  let comparison = rawAnalysis.comparison;

  // Si la bomba está apagada (PWM 0 o reposo sin carga), no disparamos alertas falsas
  const isPumpOff =
    payload.readings.pwm === 0 ||
    (payload.readings.pwm === undefined &&
      readings.current < 0.12 &&
      readings.vibration < 0.08);

  if (isPumpOff) {
    primary = normalizePumpOffAnalysis(primary);
    if (comparison && typeof comparison === 'object') {
      comparison = {
        threshold: normalizePumpOffAnalysis(comparison.threshold),
        mad_window: normalizePumpOffAnalysis(comparison.mad_window),
        ewma: normalizePumpOffAnalysis(comparison.ewma),
      };
    }
  }

  const snapshot = {
    deviceId: payload.deviceId,
    runId: payload.runId,
    timestamp: timestamp.toISOString(),
    source,
    readings,
    units,
    primary,
    comparison,
  };
  latestComparisonMap.set(payload.deviceId, snapshot);

  const measurement = await Measurement.create({
    deviceId: payload.deviceId,
    runId: payload.runId,
    timestamp,
    readings,
    units,
    source,
    analysis: {
      algorithm: primary.algorithm,
      config: primary.parameters,
      isAnomaly: primary.isAnomaly,
      score: primary.score,
      label: primary.isAnomaly ? 'anomaly' : 'normal',
    },
  });

  let anomalyEvent = null;

  if (primary.isAnomaly) {
    anomalyEvent = await AnomalyEvent.create({
      deviceId: payload.deviceId,
      runId: payload.runId,
      timestamp,
      measurementId: measurement._id,
      readings,
      units,
      algorithm: primary.algorithm,
      algorithmConfig: primary.parameters,
      result: {
        severity: 'critical',
        score: primary.score,
        affectedVariables: primary.affectedVariables,
        reason: primary.reason,
      },
    });

    console.warn(
      `🚨 ANOMALÍA [${primary.algorithm}] en ${payload.deviceId} | score=${primary.score} | ${primary.reason}`
    );
    console.log(
      `📊 Comparativo -> Threshold: ${comparison.threshold.isAnomaly} (${comparison.threshold.score}) | MAD: ${comparison.mad_window.isAnomaly} (${comparison.mad_window.score}) | EWMA: ${comparison.ewma.isAnomaly} (${comparison.ewma.score})`
    );
  }

  telemetryEvents.emit('telemetry', {
    measurement: measurement.toObject(),
    anomalyEvent: anomalyEvent ? anomalyEvent.toObject() : null,
    comparison,
  });

  return measurement;
}

export function updateDeviceStatus(deviceId, payload) {
  const statusObj = {
    deviceId,
    status: payload.status || 'unknown',
    source: payload.source || 'simulator',
    timestamp: payload.timestamp || new Date().toISOString(),
  };
  deviceStatusMap.set(deviceId, statusObj);
  telemetryEvents.emit('status', statusObj);
}

export function getDevicesStatus() {
  return Array.from(deviceStatusMap.values());
}

export function getLatestComparisons() {
  return Array.from(latestComparisonMap.values());
}

export async function getLatestMeasurements(limit = 20, filters = {}) {
  const query = {};
  if (filters.deviceId) query.deviceId = filters.deviceId;
  if (filters.runId) query.runId = filters.runId;
  if (filters.source) query.source = filters.source;

  return Measurement.find(query).sort({ timestamp: -1 }).limit(limit).lean();
}

export async function getLatestAnomalies(limit = 20, filters = {}) {
  const query = {};
  if (filters.deviceId) query.deviceId = filters.deviceId;
  if (filters.runId) query.runId = filters.runId;

  return AnomalyEvent.find(query).sort({ timestamp: -1 }).limit(limit).lean();
}

export async function getExperimentalRuns(deviceId) {
  const match = deviceId ? { deviceId } : {};

  return Measurement.aggregate([
    { $match: match },
    {
      $group: {
        _id: { runId: '$runId', deviceId: '$deviceId', source: '$source' },
        totalReadings: { $sum: 1 },
        anomaliesCount: {
          $sum: { $cond: ['$analysis.isAnomaly', 1, 0] },
        },
        startedAt: { $min: '$timestamp' },
        endedAt: { $max: '$timestamp' },
      },
    },
    { $sort: { endedAt: -1 } },

    { $limit: 50 },
    {
      $project: {
        _id: 0,
        runId: '$_id.runId',
        deviceId: '$_id.deviceId',
        source: '$_id.source',
        totalReadings: 1,
        anomaliesCount: 1,
        startedAt: 1,
        endedAt: 1,
      },
    },
  ]);
}