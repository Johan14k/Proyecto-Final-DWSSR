import { DETECTORS_CONFIG } from '../../config/detectors.config.js';
import { detectThreshold } from './threshold.detector.js';
import { detectWindowScore } from './zscore.detector.js';
import { detectEwma } from './ewma.detector.js';

export const DETECTOR_NAMES = ['threshold', 'z-score', 'ewma', 'mad'];

function plainReadings(doc) {
  const r = doc.readings;
  return r instanceof Map ? Object.fromEntries(r) : { ...(r || {}) };
}

function affectedBy(doc, algorithm) {
  const d = (doc.detectors || []).find((x) => x.algorithm === algorithm);
  return d?.isAnomaly ? d.affectedVariables || [] : [];
}

// Línea base para un detector de ventana: lecturas previas (más recientes primero)
// con la misma potencia de bomba. De cada lectura se quitan SOLO las variables que
// ese detector marcó como anómalas; así una variable con alerta no contamina la
// ventana, pero las demás siguen actualizándose.
// Si una variable lleva "readaptAfter" lecturas seguidas en alerta se acepta como
// nuevo comportamiento (cambio de régimen) y vuelve a entrar en la ventana.
export function baselineFor(history, algorithm, pumpPower, readaptAfter = Infinity) {
  const samePower = history.filter((doc) => (typeof pumpPower === 'number' ? doc.pumpPower === pumpPower : true));

  const stuck = new Set();
  if (Number.isFinite(readaptAfter) && samePower.length >= readaptAfter) {
    const recent = samePower.slice(0, readaptAfter).map((doc) => affectedBy(doc, algorithm));
    for (const key of recent[0]) if (recent.every((vars) => vars.includes(key))) stuck.add(key);
  }

  return samePower.map((doc) => {
    const readings = plainReadings(doc);
    for (const key of affectedBy(doc, algorithm)) if (!stuck.has(key)) delete readings[key];
    return readings;
  });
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
    detectWindowScore(readings, baselineFor(history, 'z-score', pumpPower, config.zscore.readaptAfter), config.zscore, 'zscore'),
    detectEwma(
      readings,
      baselineFor(history, 'ewma', pumpPower, config.ewma.readaptAfter),
      history.filter((d) => (typeof pumpPower === 'number' ? d.pumpPower === pumpPower : true)).map(plainReadings),
      config.ewma
    ),
    detectWindowScore(readings, baselineFor(history, 'mad', pumpPower, config.mad.readaptAfter), config.mad, 'mad'),
  ];
  const primaryName = config.primary === 'zscore' ? 'z-score' : config.primary;
  const primary = results.find((r) => r.algorithm === primaryName) || results[1];
  return { results, primary };
}

/**
 * Reproduce los detectores en orden sobre una serie ya guardada (para evaluar
 * fuera de línea con otra configuración). Cada elemento: { readings, pumpPower, ... }.
 */
export function runDetectorsOnSeries(series, config = DETECTORS_CONFIG, maxHistory = 120) {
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
