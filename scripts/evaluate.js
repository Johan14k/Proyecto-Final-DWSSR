// Compara los detectores sobre las MISMAS corridas etiquetadas.
// Reporta matriz de confusión, precisión, exhaustividad (recall), F1,
// tasa de falsas alarmas y latencia de detección.
//
//   node scripts/evaluate.js --runs id1,id2              (lee MongoDB, usa las decisiones guardadas)
//   node scripts/evaluate.js --runs id1,id2 --recompute  (vuelve a correr los detectores con la config actual)
//   node scripts/evaluate.js --files data/runs/a.json,data/runs/b.json --recompute
//
// Usa como prueba corridas DISTINTAS a las que usaste para calibrar (calibrate-thresholds.js).
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { parseArgs, listArg, loadFiles, loadFromMongo } from './lib/data.js';
import { runDetectorsOnSeries, DETECTOR_NAMES } from '../server/modules/detection/index.js';
import { evaluateAlgorithm } from '../server/modules/detection/metrics.js';
import { DETECTORS_CONFIG } from '../server/config/detectors.config.js';

const args = parseArgs();
const files = listArg(args.files);
const runIds = listArg(args.runs);
if (!files.length && !runIds.length) {
  console.log('Uso: node scripts/evaluate.js --runs id1,id2 [--recompute]   |   --files a.json,b.json [--recompute]');
  process.exit(1);
}

const runs = files.length ? loadFiles(files) : await loadFromMongo(runIds);
if (!runs.size) {
  console.error('No se encontraron lecturas para esas corridas.');
  process.exit(1);
}

// Cada corrida se evalúa por separado (la línea base no cruza corridas) y luego se juntan.
const allSamples = [];
for (const [runId, samples] of runs) {
  const evaluated = args.recompute ? runDetectorsOnSeries(samples, DETECTORS_CONFIG) : samples;
  allSamples.push(...evaluated.map((s) => ({ ...s, runId })));
}

const labeled = allSamples.filter((s) => s.condition && s.condition !== 'unlabeled');
const positives = labeled.filter((s) => s.condition === 'induced_anomaly' || s.condition === 'real_fault').length;

const pct = (x) => (x === null ? '—' : `${(x * 100).toFixed(1)}%`);
const num = (x, d = 2) => (x === null ? '—' : x.toFixed(d));

// Métricas por corrida (latencias) se calculan por separado para no mezclar segmentos
const results = DETECTOR_NAMES.map((alg) => {
  const global = evaluateAlgorithm(labeled, alg);
  const latencies = [];
  for (const runId of runs.keys()) {
    latencies.push(...evaluateAlgorithm(labeled.filter((s) => s.runId === runId), alg).latencies);
  }
  const detected = latencies.filter((l) => l.detected);
  return {
    ...global,
    latencies,
    events: latencies.length,
    eventsDetected: detected.length,
    meanLatencySeconds: detected.length ? detected.reduce((a, l) => a + l.latencySeconds, 0) / detected.length : null,
  };
});

const lines = [];
lines.push(`# Evaluación de detectores`);
lines.push('');
lines.push(`- Fecha: ${new Date().toISOString()}`);
lines.push(`- Corridas: ${[...runs.keys()].join(', ')}`);
lines.push(`- Lecturas etiquetadas: ${labeled.length} (positivas: ${positives}, normales: ${labeled.length - positives}); sin etiqueta ignoradas: ${allSamples.length - labeled.length}`);
lines.push(`- Decisiones: ${args.recompute ? 'recalculadas con la configuración actual' : 'las guardadas en el momento de la medición'}`);
lines.push('');
lines.push('| Detector | TP | FP | TN | FN | Precisión | Recall | F1 | Falsas alarmas | Eventos detectados | Latencia media (s) |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of results) {
  const m = r.matrix;
  lines.push(
    `| ${r.algorithm} | ${m.tp} | ${m.fp} | ${m.tn} | ${m.fn} | ${pct(r.precision)} | ${pct(r.recall)} | ${num(r.f1, 3)} | ${pct(r.falseAlarmRate)} | ${r.eventsDetected}/${r.events} | ${num(r.meanLatencySeconds, 1)} |`
  );
}
lines.push('');
lines.push('Notas: las lecturas en las que un detector de ventana aún estaba calentando (sin línea base) no cuentan para ese detector.');
lines.push('');
lines.push('## Configuración usada');
lines.push('```json');
lines.push(JSON.stringify(DETECTORS_CONFIG, null, 2));
lines.push('```');

const report = lines.join('\n');
console.log(report);

const outDir = path.resolve('results');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.writeFileSync(path.join(outDir, `evaluacion-${stamp}.md`), report);
fs.writeFileSync(
  path.join(outDir, `evaluacion-${stamp}.json`),
  JSON.stringify({ runs: [...runs.keys()], recompute: Boolean(args.recompute), config: DETECTORS_CONFIG, results }, null, 2)
);
console.log(`\n💾 Guardado en results/evaluacion-${stamp}.md y .json`);
