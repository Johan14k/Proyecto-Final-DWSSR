import { VARIABLES, VARIABLE_KEYS, EXPERIMENT_CONDITIONS, SOURCES } from './variables.js';

const MIN_VALID_DATE = Date.parse('2024-01-01T00:00:00Z');
const MAX_FUTURE_MS = 5 * 60 * 1000;

// Rangos físicos imposibles: si llega algo así es un error de lectura, no una anomalía.
const PHYSICAL_RANGES = {
  current: [-1, 20],
  vibration: [0, 16],
  temperature: [-55, 125],
  flow: [0, 100],
};

/**
 * Valida y normaliza un mensaje de telemetría. Lanza Error con un mensaje claro
 * si el mensaje no se puede usar. No escribe nada en la base de datos.
 */
export function normalizeTelemetryPayload(payload, receivedAt = new Date()) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('El mensaje de telemetría no es un objeto JSON válido');
  }

  const { deviceId, runId, readings } = payload;
  if (!deviceId || typeof deviceId !== 'string') throw new Error('Falta el campo obligatorio deviceId');
  if (!runId || typeof runId !== 'string') throw new Error('Falta el campo obligatorio runId');
  if (!readings || typeof readings !== 'object') throw new Error('Falta el objeto readings con las mediciones');

  const cleanReadings = {};
  const missing = [];
  for (const key of VARIABLE_KEYS) {
    if (!(key in readings)) continue;
    const value = readings[key];
    if (value === null) {
      missing.push(key); // el sensor no respondió: se registra como faltante
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`La lectura "${key}" debe ser un número o null`);
    }
    const [lo, hi] = PHYSICAL_RANGES[key];
    if (value < lo || value > hi) {
      throw new Error(`La lectura "${key}"=${value} está fuera del rango físico posible [${lo}, ${hi}]`);
    }
    cleanReadings[key] = value;
  }

  if (Object.keys(cleanReadings).length === 0) {
    throw new Error('El mensaje no trae ninguna lectura numérica válida');
  }

  const units = {};
  for (const key of Object.keys(cleanReadings)) {
    units[key] = payload.units?.[key] || VARIABLES[key].unit;
  }

  let timestamp = receivedAt;
  let timeSource = 'server';
  if (payload.timestamp) {
    const t = Date.parse(payload.timestamp);
    if (!Number.isNaN(t) && t >= MIN_VALID_DATE && t <= receivedAt.getTime() + MAX_FUTURE_MS) {
      timestamp = new Date(t);
      timeSource = 'device';
    }
  }

  const meta = payload.meta || {};
  const source = SOURCES.includes(meta.source) ? meta.source : 'simulator';
  const condition = EXPERIMENT_CONDITIONS.includes(meta.condition) ? meta.condition : 'unlabeled';
  const pumpPower =
    typeof meta.pumpPower === 'number' && meta.pumpPower >= 0 && meta.pumpPower <= 100
      ? Math.round(meta.pumpPower)
      : null;
  const samplingHz = typeof meta.samplingHz === 'number' ? meta.samplingHz : null;

  return {
    deviceId: deviceId.trim(),
    runId: runId.trim(),
    timestamp,
    timeSource,
    receivedAt,
    readings: cleanReadings,
    units,
    missing,
    source,
    condition,
    pumpPower,
    samplingHz,
  };
}

export function normalizeStatusPayload(payload, deviceIdFromTopic) {
  if (!payload || typeof payload !== 'object') throw new Error('El mensaje de estado no es JSON válido');
  const status = ['online', 'offline'].includes(payload.status) ? payload.status : null;
  if (!status) throw new Error('El estado debe ser "online" u "offline"');
  return {
    deviceId: payload.deviceId || deviceIdFromTopic,
    status,
    source: SOURCES.includes(payload.source) ? payload.source : 'simulator',
    pumpPower: typeof payload.pumpPower === 'number' ? payload.pumpPower : undefined,
    runId: typeof payload.runId === 'string' ? payload.runId : undefined,
    timestamp: payload.timestamp || new Date().toISOString(),
  };
}
