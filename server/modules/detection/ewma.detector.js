// EWMA (promedio móvil exponencialmente ponderado), adaptado del trabajo de la rama dev.
// Suaviza el ruido y detecta cambios SOSTENIDOS que un pico aislado no explicaría.
//   z_t = λ·x_t + (1 − λ)·z_{t−1}
//   alerta si |z_t − μ| > L · σ · sqrt(λ / (2 − λ))
// μ y σ salen de la misma línea base por corrida y potencia que usan z-score y MAD.
import { mean, stdDev } from './zscore.detector.js';

export function detectEwma(readings, baseline, recentRaw, config) {
  const { lambda, L } = config;

  if (baseline.length < config.minSamples) {
    return {
      algorithm: 'ewma',
      config,
      isAnomaly: false,
      severity: null,
      score: 0,
      affectedVariables: [],
      warmingUp: true,
      reason: `Recopilando línea base (${baseline.length}/${config.minSamples} muestras)`,
    };
  }

  const factor = Math.sqrt(lambda / (2 - lambda));
  let maxScore = 0;
  const affectedVariables = [];
  const details = [];

  for (const [key, current] of Object.entries(readings)) {
    if (typeof current !== 'number') continue;
    const base = baseline
      .map((r) => r[key])
      .filter((v) => typeof v === 'number' && !Number.isNaN(v))
      .slice(0, config.windowSize);
    if (base.length < config.minSamples) continue;

    const mu = mean(base);
    const sigma = Math.max(stdDev(base), config.minStd?.[key] ?? 1e-4);

    // Recorre las lecturas recientes en orden cronológico y termina con la actual
    const series = recentRaw
      .map((r) => r[key])
      .filter((v) => typeof v === 'number' && !Number.isNaN(v))
      .slice(0, config.memory)
      .reverse();
    series.push(current);

    let z = mu;
    for (const x of series) z = lambda * x + (1 - lambda) * z;

    const score = Math.abs(z - mu) / (sigma * factor);
    maxScore = Math.max(maxScore, score);
    if (score > L) {
      affectedVariables.push(key);
      details.push(`${key}: EWMA=${z.toFixed(3)} (μ=${mu.toFixed(3)}, score=${score.toFixed(2)} > ${L})`);
    }
  }

  const isAnomaly = affectedVariables.length > 0;
  return {
    algorithm: 'ewma',
    config,
    isAnomaly,
    severity: !isAnomaly ? null : maxScore >= L * 1.5 ? 'critical' : 'warning',
    score: Number(maxScore.toFixed(2)),
    affectedVariables,
    warmingUp: false,
    reason: isAnomaly ? `Cambio sostenido: ${details.join('; ')}` : 'Tendencia estable (EWMA)',
  };
}
