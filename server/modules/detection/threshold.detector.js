export const THRESHOLD_VERSION = '1.0.0';

export const DEFAULT_THRESHOLD_LIMITS = {
  current: { min: 0.5, max: 2.2 },      // A (normal sim: ~1.3 - 1.6 A)
  vibration: { min: 0.0, max: 0.85 },   // g (normal sim: ~0.28 - 0.45 g)
  temperature: { min: 15.0, max: 42.0 } // °C (normal sim: ~33 - 36 °C)
};

export function evaluateThreshold(readings, limits = DEFAULT_THRESHOLD_LIMITS) {
  const affectedVariables = [];
  const reasons = [];
  let maxScore = 0;

  for (const [variable, bounds] of Object.entries(limits)) {
    const value = readings?.[variable];
    if (typeof value !== 'number' || Number.isNaN(value)) continue;

    if (value > bounds.max) {
      const ratio = (value - bounds.max) / Math.max(bounds.max - bounds.min, 0.001);
      maxScore = Math.max(maxScore, Number((1 + ratio).toFixed(4)));
      affectedVariables.push(variable);
      reasons.push(`${variable}=${value} supera máximo (${bounds.max})`);
    } else if (value < bounds.min) {
      const ratio = (bounds.min - value) / Math.max(bounds.max - bounds.min, 0.001);
      maxScore = Math.max(maxScore, Number((1 + ratio).toFixed(4)));
      affectedVariables.push(variable);
      reasons.push(`${variable}=${value} debajo del mínimo (${bounds.min})`);
    }
  }

  const isAnomaly = affectedVariables.length > 0;

  return {
    algorithm: 'threshold',
    version: THRESHOLD_VERSION,
    isAnomaly,
    score: maxScore,
    label: isAnomaly ? 'anomaly' : 'normal',
    affectedVariables,
    reason: isAnomaly ? reasons.join('; ') : 'Dentro de límites fijos',
    parameters: { limits }
  };
}