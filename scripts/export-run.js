// Exporta corridas de MongoDB a data/runs/<runId>.json (para respaldo, reproducción y evaluación).
//   node scripts/export-run.js --runs run-20261211T101500,run-20261211T103000
//   node scripts/export-run.js --all
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { parseArgs, listArg, loadFromMongo } from './lib/data.js';

const args = parseArgs();
const runIds = listArg(args.runs);
if (!runIds.length && !args.all) {
  console.log('Uso: node scripts/export-run.js --runs id1,id2   |   --all');
  process.exit(1);
}

const runs = await loadFromMongo(runIds);
const outDir = path.resolve('data/runs');
fs.mkdirSync(outDir, { recursive: true });

for (const [runId, samples] of runs) {
  const file = path.join(outDir, `${runId.replace(/[^\w.-]/g, '_')}.json`);
  const conditions = [...new Set(samples.map((s) => s.condition))];
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        runId,
        deviceId: samples[0]?.deviceId,
        exportedAt: new Date().toISOString(),
        samplesCount: samples.length,
        conditions,
        samples,
      },
      null,
      2
    )
  );
  console.log(`💾 ${runId}: ${samples.length} lecturas (${conditions.join(', ')}) -> ${path.relative(process.cwd(), file)}`);
}
