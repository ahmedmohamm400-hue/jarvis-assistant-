import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  hudTelemetryKind,
  radarSweepAngle,
  radarSweepTrail,
  shouldAnimateHudTelemetry,
  thinkingPulseAlpha,
  thinkingPulseScale,
  thinkingTickCount
} from "../orb-telemetry.js";

const orb = readFileSync(new URL("../orb.js", import.meta.url), "utf8");
const telemetry = readFileSync(new URL("../orb-telemetry.js", import.meta.url), "utf8");

test("researching mode uses radar telemetry and thinking mode uses pulse ticks", () => {
  assert.equal(hudTelemetryKind("researching"), "radar");
  assert.equal(hudTelemetryKind("thinking"), "pulse");
  assert.equal(hudTelemetryKind("idle"), "none");
  assert.equal(hudTelemetryKind("speaking"), "none");
});

test("radar sweep advances over time and freezes under reduced motion", () => {
  assert.equal(shouldAnimateHudTelemetry(true), false);
  assert.equal(shouldAnimateHudTelemetry(false), true);
  const frozen = radarSweepAngle(12.5, true);
  assert.equal(frozen, -Math.PI / 2);
  assert.equal(radarSweepAngle(99, true), frozen);
  const first = radarSweepAngle(0.2, false);
  const later = radarSweepAngle(0.8, false);
  assert.notEqual(first, later);
  assert.ok(radarSweepTrail(true) < radarSweepTrail(false));
});

test("thinking pulses stay static and calmer when reduced motion is active", () => {
  const movingA = thinkingPulseScale(0.1, false, 0);
  const movingB = thinkingPulseScale(0.7, false, 0);
  assert.notEqual(movingA, movingB);
  assert.equal(thinkingPulseScale(0.1, true, 1), thinkingPulseScale(4.2, true, 1));
  assert.ok(thinkingTickCount(true) < thinkingTickCount(false));
  assert.ok(thinkingPulseAlpha(0.2, true, 0, false) > 0);
  assert.ok(thinkingPulseAlpha(0.2, false, 0, true) > 0);
});

test("orb canvas draws researching radar and thinking pulses for both themes", () => {
  assert.match(orb, /from '\.\/orb-telemetry\.js'/);
  assert.match(orb, /function drawResearchRadar\(/);
  assert.match(orb, /function drawThinkingPulses\(/);
  assert.match(orb, /function drawHudTelemetry\(/);
  assert.match(orb, /drawHudTelemetry\(mid, radius, rgb, light, t, mode, reduced\)/);
  assert.match(orb, /hudTelemetryKind\(mode\)/);
  assert.match(orb, /radarSweepAngle\(t, reduced\)/);
  assert.match(orb, /thinkingPulseScale\(t, reduced, ring\)/);
  assert.match(orb, /document\.documentElement\.dataset\.theme === 'light'/);
  assert.match(orb, /LIGHT_MODES/);
  assert.match(orb, /shouldAnimateHudTelemetry\(still\.matches\)/);
  assert.match(orb, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(telemetry, /innerHTML|outerHTML/);
});
