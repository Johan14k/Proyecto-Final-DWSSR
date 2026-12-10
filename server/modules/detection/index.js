import { DETECTORS_CONFIG } from '../../config/detectors.config.js';
import { detectThreshold } from './threshold.detector.js';
import { detectWindowScore } from './zscore.detector.js';

export const DETECTOR_NAMES = ['threshold', 'z-score', 'mad'];

function plainReadings(doc) {
  const r = doc.readings;
  return r instanceof Map ? Object.fromEntries(r) : { ...(r || {}) };
}

function flaggedBy(doc, algorithm) {
  const d = (doc.detectors || []).find((x) => x.algorithm === algorithm);
  return Boolean(d?.isAnomaly);
}

// Línea base para un detector de ventana: lecturas previas (más recientes primero)
// con la misma potencia de bomba que ese detector no marcó como anómalas.
export function baselineFor(history, algorithm, pumpPower) {
  return history
    .filter((doc) => (typeof pumpPower === 'number' ? doc.pumpPower === pumpPower : true))
    .filter((doc) => !flaggedBy(doc, algorithm))
    .map(plainReadings);
}

/**
 * Corre los tres detectores sobre una lectura.
 * @param {object} readings  { current, vibration, temperature, flow } (solo números)
 * @param {Array}  history   mediciones previas de la corrida, más recientes primero
 * @param {object} context   { pumpPower }
 */
export function runDetectors(readings, history, context = {}, config = DETECTORS_CONFIG) {
  const { pumpPower } = context;
  const results = [
    detectThreshold(readings, config.threshold, context),
    detectWindowScore(readings, baselineFor(history, 'z-score', pumpPower), config.zscore, 'zscore'),
    detectWindowScore(readings, baselineFor(history, 'mad', pumpPower), config.mad, 'mad'),
  ];
  const primaryName = config.primary === 'zscore' ? 'z-score' : config.primary;
  const primary = results.find((r) => r.algorithm === primaryName) || results[1];
  return { results, primary };
}

/**
 * Reproduce los detectores en orden sobre una serie ya guardada (para evaluar
 * fuera de línea con otra configuración). Cada elemento: { readings, pumpPower, ... }.
 */
export function runDetectorsOnSeries(series, config = DETECTORS_CONFIG, maxHistory = 60) {
  const history = [];
  return series.map((item) => {
    const readings = Object.fromEntries(
      Object.entries(plainReadings(item)).filter(([, v]) => typeof v === 'number')
    );
    const { results } = runDetectors(readings, history, { pumpPower: item.pumpPower }, config);
    const evaluated = { ...item, detectors: results };
    history.unshift({ readings, pumpPower: item.pumpPower, detectors: results });
    if (history.length > maxHistory) history.pop();
    return evaluated;
  });
}
