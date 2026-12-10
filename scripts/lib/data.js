// Carga corridas desde MongoDB o desde archivos JSON exportados (data/runs/*.json).
import fs from 'fs';
import path from 'path';

export function parseArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[key] = true;
    else {
      args[key] = next;
      i++;
    }
  }
  return args;
}

export function listArg(value) {
  if (!value || value === true) return [];
  return String(value).split(',').map((s) => s.trim()).filter(Boolean);
}

export function toPlain(m) {
  const readings = m.readings instanceof Map ? Object.fromEntries(m.readings) : { ...(m.readings || {}) };
  return {
    runId: m.runId,
    deviceId: m.deviceId,
    timestamp: new Date(m.timestamp).toISOString(),
    readings,
    units: m.units instanceof Map ? Object.fromEntries(m.units) : m.units,
    missing: m.missing || [],
    source: m.source,
    condition: m.condition || 'unlabeled',
    pumpPower: m.pumpPower ?? null,
    samplingHz: m.samplingHz ?? null,
    detectors: m.detectors || [],
  };
}

export function groupByRun(samples) {
  const runs = new Map();
  for (const s of samples) {
    if (!runs.has(s.runId)) runs.set(s.runId, []);
    runs.get(s.runId).push(s);
  }
  for (const list of runs.values()) list.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  return runs;
}

export function loadFiles(files) {
  const samples = [];
  for (const f of files) {
    const json = JSON.parse(fs.readFileSync(path.resolve(f), 'utf8'));
    const list = Array.isArray(json) ? json : json.samples;
    for (const s of list) samples.push(toPlain({ ...s, runId: s.runId || json.runId, deviceId: s.deviceId || json.deviceId }));
  }
  return groupByRun(samples);
}

export async function loadFromMongo(runIds) {
  const { default: mongoose } = await import('mongoose');
  const { default: Measurement } = await import('../../server/modules/telemetry/measurement.model.js');
  if (!process.env.MONGODB_URI) throw new Error('Falta MONGODB_URI en el .env');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  try {
    const filter = runIds.length ? { runId: { $in: runIds } } : {};
    const docs = await Measurement.find(filter).sort({ timestamp: 1 }).lean();
    return groupByRun(docs.map(toPlain));
  } finally {
    await mongoose.disconnect();
  }
}
