/** Pure HUD radar / thinking telemetry math. Canvas drawing stays in orb.js. */

export function hudTelemetryKind(mode) {
  if (mode === 'researching') return 'radar';
  if (mode === 'thinking') return 'pulse';
  return 'none';
}

export function shouldAnimateHudTelemetry(reducedMotion) {
  return !reducedMotion;
}

export function radarSweepAngle(timeSeconds, reducedMotion) {
  if (reducedMotion) return -Math.PI / 2;
  const t = Number.isFinite(timeSeconds) ? timeSeconds : 0;
  const turn = (t * 1.65) % (Math.PI * 2);
  return turn < 0 ? turn + Math.PI * 2 : turn;
}

export function radarSweepTrail(reducedMotion) {
  return reducedMotion ? 0.28 : 0.62;
}

export function thinkingPulseScale(timeSeconds, reducedMotion, ringIndex = 0) {
  const index = Number.isFinite(ringIndex) ? Math.max(0, ringIndex) : 0;
  if (reducedMotion) return 1.08 + index * 0.14;
  const t = Number.isFinite(timeSeconds) ? timeSeconds : 0;
  const phase = ((t * 0.85) + index * 0.28) % 1;
  const wrapped = phase < 0 ? phase + 1 : phase;
  return 0.94 + wrapped * 0.52;
}

export function thinkingPulseAlpha(timeSeconds, reducedMotion, ringIndex = 0, light = false) {
  const base = light ? 0.55 : 0.42;
  if (reducedMotion) return base * (0.72 - ringIndex * 0.12);
  const scale = thinkingPulseScale(timeSeconds, false, ringIndex);
  const fade = Math.max(0.12, 1.46 - scale);
  return Math.min(0.9, base * fade * 1.35);
}

export function thinkingTickCount(reducedMotion) {
  return reducedMotion ? 12 : 24;
}
