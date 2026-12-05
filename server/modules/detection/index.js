import { evaluateThreshold } from './threshold.detector.js';
import { MadWindowDetector } from './mad.detector.js';
import { EwmaDetector } from './ewma.detector.js';

export const madDetector = new MadWindowDetector({
  windowSize: 20,
  minSamples: 5,
  zThreshold: 3.5,
  freezeOnAnomaly: true
});

export const ewmaDetector = new EwmaDetector({
  lambda: 0.25,
  limitL: 3.0
});

export function analyzeTelemetry(deviceId, readings) {
  const active = process.env.ACTIVE_DETECTOR || 'mad_window';

  const comparison = {
    threshold: evaluateThreshold(readings),
    mad_window: madDetector.evaluate(deviceId, readings),
    ewma: ewmaDetector.evaluate(deviceId, readings)
  };

  const primary = comparison[active] || comparison.mad_window;

  return {
    primary,
    comparison
  };
}