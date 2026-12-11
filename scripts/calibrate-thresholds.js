// Propone umbrales fijos a partir de corridas NORMALES (conjunto de ajuste).
// Para cada variable y condición (bomba encendida/apagada) calcula media, desviación
// y percentiles, y sugiere: max = media + k·desv, min = media − k·desv.
//
//   node scripts/calibrate-thresholds.js --runs id1,id2 [--k 4]
//   node scripts/calibrate-thresholds.js --files data/runs/a.json [--k 4]
//
// Copia el bloque "limits" que imprime en server/config/detectors.config.js.
import 'dotenv/config';
import { parseArgs, listArg, loadFiles, loadFromMongo } from './lib/data.js';
import { mean, stdDev } from '../server/modules/detection/zscore.detector.js';

const args = parseArgs();
const k = Number(args.k) || 4;
const files = listArg(args.files);
const runIds = listArg(args.runs);
if (!files.length && !runIds.length) {
  console.log('Uso: node scripts/calibrate-thresholds.js --runs id1,id2 [--k 4]   |   --files a.json [--k 4]');
  process.exit(1);
}

const runs = files.length ? loadFiles(files) : await loadFromMongo(runIds);
const normal = [...runs.values()].flat().filter((s) => s.condition === 'normal');
if (!normal.length) {
  console.error('No hay lecturas con etiqueta "normal" en esas corridas.');
  process.exit(1);
}

const percentile = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const r3 = (x) => Number(x.toFixed(3));

// Variables donde un valor demasiado BAJO también indica problema con la bomba encendida
const LOWER_BOUND_WHEN_ON = new Set(['current', 'flow']);

const limits = { pumpOn: {}, pumpOff: {} };
console.log(`Lecturas normales: ${normal.length} · k = ${k}\n`);
for (const mode of ['pumpOn', 'pumpOff']) {
  const subset = normal.filter((s) => (mode === 'pumpOn' ? (s.pumpPower ?? 100) > 0 : s.pumpPower === 0));
  console.log(`== ${mode} (${subset.length} lecturas) ==`);
  if (!subset.length) continue;
  for (const key of ['current', 'vibration', 'temperature', 'flow']) {
    const vals = subset.map((s) => s.readings[key]).filter((v) => typeof v === 'number');
    if (vals.length < 10) continue;
    const m = mean(vals);
    const sd = stdDev(vals);
    console.log(
      `${key.padEnd(12)} n=${vals.length} media=${r3(m)} desv=${r3(sd)} p1=${r3(percentile(vals, 1))} p99=${r3(percentile(vals, 99))}`
    );
    limits[mode][key] = { max: r3(m + k * sd) };
    if (mode === 'pumpOn' && LOWER_BOUND_WHEN_ON.has(key)) limits[mode][key].min = r3(Math.max(0, m - k * sd));
  }
  console.log('');
}

console.log('Pega esto en DETECTORS_CONFIG.threshold.limits:\n');
console.log(JSON.stringify(limits, null, 2));
