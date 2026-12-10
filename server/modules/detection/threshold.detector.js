// Referencia base: umbrales fijos por variable y condición de operación.
// Sirve para comparar; por sí solo no cuenta como método de detección de anomalías.

function pickLimits(config, pumpPower) {
  const pumpOn = typeof pumpPower === 'number' ? pumpPower > 0 : true;
  return { mode: pumpOn ? 'pumpOn' : 'pumpOff', limits: config.limits[pumpOn ? 'pumpOn' : 'pumpOff'] || {} };
}

export function detectThreshold(readings, config, context = {}) {
  const { mode, limits } = pickLimits(config, context.pumpPower);
  const affectedVariables = [];
  const details = [];
  let maxExcess = 0; // cuánto se pasó (relativo al límite) la peor variable

  for (const [key, value] of Object.entries(readings)) {
    if (typeof value !== 'number') continue;
    const lim = limits[key];
    if (!lim) continue;

    if (typeof lim.max === 'number' && value > lim.max) {
      affectedVariables.push(key);
      details.push(`${key}=${value} > ${lim.max}`);
      maxExcess = Math.max(maxExcess, (value - lim.max) / Math.max(Math.abs(lim.max), 1e-6));
    } else if (typeof lim.min === 'number' && value < lim.min) {
      affectedVariables.push(key);
      details.push(`${key}=${value} < ${lim.min}`);
      maxExcess = Math.max(maxExcess, (lim.min - value) / Math.max(Math.abs(lim.min), 1e-6));
    }
  }

  const isAnomaly = affectedVariables.length > 0;
  return {
    algorithm: 'threshold',
    config: { version: config.version, mode, limits },
    isAnomaly,
    severity: isAnomaly ? (maxExcess >= 0.5 ? 'critical' : 'warning') : null,
    score: Number(maxExcess.toFixed(3)),
    affectedVariables,
    reason: isAnomaly
      ? `Fuera de umbral (${mode}): ${details.join(', ')}`
      : `Dentro de umbrales (${mode})`,
  };
}
