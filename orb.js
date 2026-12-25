// Holographic particle orb. Reads the state main.js writes to data-mode.
import {
  clampAudioLevel,
  decaySpeechPulse,
  pulseSpeechBoundaryLevel,
  shouldEnableAudioReactiveMotion,
  shouldHoldSpeechReactiveMode,
  smoothAudioLevel
} from './orb-audio.js';
import {
  hudTelemetryKind,
  radarSweepAngle,
  radarSweepTrail,
  shouldAnimateHudTelemetry,
  thinkingPulseAlpha,
  thinkingPulseScale,
  thinkingTickCount
} from './orb-telemetry.js';

const host = typeof document !== 'undefined' ? document.getElementById('assistant-orb') : null;
const still = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false };

let audioTarget = 0;
let audioSmoothed = 0;
let speechPulse = 0;
let liveAudio = false;
let lastLiveAudioAt = 0;
let speechBoundaryLatched = false;
const LIVE_AUDIO_HOLD_MS = 520;

function reducedMotionActive() {
  return Boolean(still && still.matches);
}

function markLiveAudio() {
  liveAudio = true;
  lastLiveAudioAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function setAudioLevel(level) {
  if (!shouldEnableAudioReactiveMotion(reducedMotionActive())) {
    audioTarget = 0;
    audioSmoothed = 0;
    liveAudio = false;
    speechBoundaryLatched = false;
    return;
  }
  audioTarget = clampAudioLevel(level);
  markLiveAudio();
}

export function pulseSpeechBoundary(intensity = 0.74) {
  if (!shouldEnableAudioReactiveMotion(reducedMotionActive())) {
    speechPulse = 0;
    return;
  }
  speechPulse = pulseSpeechBoundaryLevel(speechPulse, intensity);
  speechBoundaryLatched = true;
  markLiveAudio();
}

export function resetAudioReactive() {
  audioTarget = 0;
  audioSmoothed = 0;
  speechPulse = 0;
  liveAudio = false;
  lastLiveAudioAt = 0;
  speechBoundaryLatched = false;
}

export function getOrbAudioState() {
  return {
    target: audioTarget,
    smoothed: audioSmoothed,
    pulse: speechPulse,
    live: liveAudio,
    latched: speechBoundaryLatched,
    reducedMotion: reducedMotionActive()
  };
}

if (host) {
  host.setAudioLevel = setAudioLevel;
  host.pulseSpeechBoundary = pulseSpeechBoundary;
  host.resetAudioReactive = resetAudioReactive;

  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.className = 'orb-canvas';
  host.prepend(canvas);
  host.classList.add('has-canvas');
  const plasma = host.querySelector('.orb-plasma');
  if (plasma) plasma.hidden = true;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // colour (r,g,b), spin speed, pulse strength
    const DARK_MODES = {
      idle: [[97, 217, 246], 0.25, 0.025], listening: [[140, 240, 255], 0.5, 0.09],
      thinking: [[169, 149, 255], 1.5, 0.05], researching: [[108, 157, 255], 1.1, 0.04],
      speaking: [[115, 222, 179], 0.6, 0.16], responding: [[97, 217, 246], 0.8, 0.09],
      alert: [[234, 193, 123], 0.4, 0.06], error: [[241, 138, 149], 0.3, 0.05]
    };
    const LIGHT_MODES = {
      idle: [[8, 92, 122], 0.25, 0.025], listening: [[6, 110, 140], 0.5, 0.09],
      thinking: [[72, 52, 150], 1.5, 0.05], researching: [[28, 78, 168], 1.1, 0.04],
      speaking: [[12, 112, 82], 0.6, 0.16], responding: [[8, 92, 122], 0.8, 0.09],
      alert: [[140, 92, 18], 0.4, 0.06], error: [[160, 48, 62], 0.3, 0.05]
    };
    const COUNT = 420;
    const dots = Array.from({ length: COUNT }, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / COUNT;
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.399963;
      return [Math.cos(a) * r, y, Math.sin(a) * r];
    });
    let spin = 0;
    let last = performance.now();
    let frame = 0;
    let cachedWidth = 0;
    let cachedHeight = 0;
    let cachedDpr = 1;
    let orbIntersecting = true;
    let orbDestroyed = false;
    let resizeObserver = null;
    let intersectionObserver = null;
    const PARTICLE_BUCKETS = 6;
    const particleBuckets = Array.from({ length: PARTICLE_BUCKETS }, () => []);

    function isLightTheme() {
      return document.documentElement.dataset.theme === 'light';
    }

    function currentModeState() {
      const modes = isLightTheme() ? LIGHT_MODES : DARK_MODES;
      return modes[host.dataset.mode] || modes.idle;
    }

    const [initialColour, initialSpeed, initialPulse] = currentModeState();
    let colour = [...initialColour];
    let speed = initialSpeed;
    let pulse = initialPulse;

    function liveAudioEnergy(now, mode) {
      if (!shouldEnableAudioReactiveMotion(still.matches)) return 0;
      if (mode !== 'listening' && mode !== 'speaking') return 0;
      if (!liveAudio && !speechBoundaryLatched) return 0;
      if (!shouldHoldSpeechReactiveMode({
        liveAudio,
        speechBoundaryLatched: speechBoundaryLatched && mode === 'speaking',
        elapsedMs: now - lastLiveAudioAt,
        holdMs: LIVE_AUDIO_HOLD_MS,
        audioSmoothed,
        speechPulse
      })) {
        liveAudio = false;
        return 0;
      }
      return clampAudioLevel(Math.max(audioSmoothed, speechPulse));
    }

    function drawHudTicks(mid, radius, rgb, light) {
      const ticks = 48;
      ctx.lineWidth = Math.max(1, canvas.width * 0.004);
      const majorAlpha = light ? 0.72 : 0.7;
      const minorAlpha = light ? 0.72 : 0.32;
      ctx.strokeStyle = `rgba(${rgb},${majorAlpha})`;
      ctx.beginPath();
      for (let i = 0; i < ticks; i += 4) {
        const angle = (i / ticks) * Math.PI * 2 + spin * 0.15;
        const heading = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        if (heading > Math.PI * 0.38 && heading < Math.PI * 0.62) continue;
        const outer = radius * 1.72;
        const inner = outer - radius * 0.16;
        ctx.moveTo(mid + Math.cos(angle) * inner, mid + Math.sin(angle) * inner);
        ctx.lineTo(mid + Math.cos(angle) * outer, mid + Math.sin(angle) * outer);
      }
      ctx.stroke();
      ctx.strokeStyle = `rgba(${rgb},${minorAlpha})`;
      ctx.beginPath();
      for (let i = 0; i < ticks; i += 1) {
        if (i % 4 === 0) continue;
        const angle = (i / ticks) * Math.PI * 2 + spin * 0.15;
        const heading = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        if (heading > Math.PI * 0.38 && heading < Math.PI * 0.62) continue;
        const outer = radius * 1.72;
        const inner = outer - radius * 0.08;
        ctx.moveTo(mid + Math.cos(angle) * inner, mid + Math.sin(angle) * inner);
        ctx.lineTo(mid + Math.cos(angle) * outer, mid + Math.sin(angle) * outer);
      }
      ctx.stroke();
    }

    function drawSegmentedRings(mid, radius, rgb, light, energy) {
      const rings = [
        [1.18, 10, 0.42, 1],
        [1.38, 14, 0.28, -0.7],
        [1.56, 8, 0.55, 0.45]
      ];
      rings.forEach(([reach, segments, gap, dir], ringIndex) => {
        const ringRadius = radius * (reach + energy * (0.035 + ringIndex * 0.012));
        ctx.lineWidth = Math.max(1.2, canvas.width * (ringIndex === 0 ? 0.008 : 0.005));
        for (let i = 0; i < segments; i += 1) {
          const start = spin * dir + (i * Math.PI * 2) / segments;
          const sweep = ((Math.PI * 2) / segments) * (1 - gap);
          const alpha = (light ? 0.78 - ringIndex * 0.12 : 0.62 - ringIndex * 0.12) + energy * 0.18;
          ctx.strokeStyle = `rgba(${rgb},${Math.min(0.95, alpha)})`;
          ctx.beginPath();
          ctx.arc(mid, mid, ringRadius, start, start + sweep);
          ctx.stroke();
        }
      });
    }

    function drawCornerBrackets(rgb, light) {
      const inset = canvas.width * 0.06;
      const arm = canvas.width * 0.09;
      ctx.strokeStyle = `rgba(${rgb},${light ? 0.7 : 0.45})`;
      ctx.lineWidth = Math.max(1.2, canvas.width * 0.006);
      const corners = [
        [inset, inset, 1, 1],
        [canvas.width - inset, inset, -1, 1],
        [inset, canvas.height - inset, 1, -1],
        [canvas.width - inset, canvas.height - inset, -1, -1]
      ];
      corners.forEach(([x, y, dx, dy]) => {
        ctx.beginPath();
        ctx.moveTo(x + dx * arm, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + dy * arm);
        ctx.stroke();
      });
    }

    function drawResearchRadar(mid, radius, rgb, light, t, reduced) {
      const rings = [1.02, 1.26, 1.5];
      ctx.lineWidth = Math.max(1, canvas.width * 0.004);
      rings.forEach((reach, index) => {
        ctx.strokeStyle = `rgba(${rgb},${light ? 0.42 - index * 0.08 : 0.34 - index * 0.06})`;
        ctx.beginPath();
        ctx.arc(mid, mid, radius * reach, 0, Math.PI * 2);
        ctx.stroke();
      });
      ctx.strokeStyle = `rgba(${rgb},${light ? 0.38 : 0.28})`;
      ctx.beginPath();
      ctx.moveTo(mid - radius * 1.5, mid);
      ctx.lineTo(mid + radius * 1.5, mid);
      ctx.moveTo(mid, mid - radius * 1.5);
      ctx.lineTo(mid, mid + radius * 1.5);
      ctx.stroke();

      const angle = radarSweepAngle(t, reduced);
      const trail = radarSweepTrail(reduced);
      const steps = reduced ? 4 : 12;
      for (let i = 0; i < steps; i += 1) {
        const fade = 1 - i / steps;
        ctx.strokeStyle = `rgba(${rgb},${(light ? 0.62 : 0.78) * fade})`;
        ctx.lineWidth = Math.max(1.2, canvas.width * 0.007);
        ctx.beginPath();
        ctx.arc(mid, mid, radius * 1.5, angle - trail * ((i + 1) / steps), angle - trail * (i / steps));
        ctx.stroke();
      }
      ctx.strokeStyle = `rgba(${rgb},${light ? 0.86 : 0.92})`;
      ctx.lineWidth = Math.max(1.4, canvas.width * 0.008);
      ctx.beginPath();
      ctx.moveTo(mid, mid);
      ctx.lineTo(mid + Math.cos(angle) * radius * 1.5, mid + Math.sin(angle) * radius * 1.5);
      ctx.stroke();
    }

    function drawThinkingPulses(mid, radius, rgb, light, t, reduced) {
      const ticks = thinkingTickCount(reduced);
      for (let ring = 0; ring < 3; ring += 1) {
        const scale = thinkingPulseScale(t, reduced, ring);
        const alpha = thinkingPulseAlpha(t, reduced, ring, light);
        const ringRadius = radius * scale;
        ctx.strokeStyle = `rgba(${rgb},${alpha})`;
        ctx.lineWidth = Math.max(1.1, canvas.width * 0.005);
        ctx.beginPath();
        ctx.arc(mid, mid, ringRadius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = Math.max(1, canvas.width * 0.004);
        for (let i = 0; i < ticks; i += 1) {
          if (i % 2 === 1 && reduced) continue;
          const tickAngle = (i / ticks) * Math.PI * 2;
          const inner = ringRadius - radius * 0.05;
          const outer = ringRadius + (i % 4 === 0 ? radius * 0.07 : radius * 0.035);
          ctx.beginPath();
          ctx.moveTo(mid + Math.cos(tickAngle) * inner, mid + Math.sin(tickAngle) * inner);
          ctx.lineTo(mid + Math.cos(tickAngle) * outer, mid + Math.sin(tickAngle) * outer);
          ctx.stroke();
        }
      }
    }

    function drawHudTelemetry(mid, radius, rgb, light, t, mode, reduced) {
      const kind = hudTelemetryKind(mode);
      if (kind === 'radar') drawResearchRadar(mid, radius, rgb, light, t, reduced);
      else if (kind === 'pulse') drawThinkingPulses(mid, radius, rgb, light, t, reduced);
    }

    function drawWaveform(mid, radius, rgb, light, t, mode, energy, reactive) {
      if (mode !== 'listening' && mode !== 'speaking') return;
      const bars = 18;
      const width = radius * 1.15;
      const left = mid - width / 2;
      const base = mid + radius * 1.22;
      const barWidth = width / (bars * 1.55);
      ctx.fillStyle = `rgba(${rgb},${light ? 0.82 : 0.7})`;
      for (let i = 0; i < bars; i += 1) {
        let wave;
        if (still.matches) wave = 0.45;
        else if (reactive) {
          const shimmer = 0.42 + Math.abs(Math.sin(t * (mode === 'speaking' ? 11 : 8) + i * 0.62)) * 0.58;
          wave = 0.16 + energy * shimmer;
        } else {
          wave = 0.28 + Math.abs(Math.sin(t * (mode === 'speaking' ? 9 : 6) + i * 0.55)) * 0.72;
        }
        const height = radius * 0.28 * wave;
        ctx.fillRect(left + i * (barWidth * 1.55), base - height, barWidth, height);
      }
    }

    function syncCanvasMetrics() {
      cachedWidth = canvas.clientWidth || host.clientWidth || 0;
      cachedHeight = canvas.clientHeight || cachedWidth;
      cachedDpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelSize = Math.round(cachedWidth * cachedDpr);
      if (pixelSize && (canvas.width !== pixelSize || canvas.height !== pixelSize)) {
        canvas.width = canvas.height = pixelSize;
      }
    }

    function draw(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!cachedWidth) syncCanvasMetrics();
      const light = isLightTheme();
      const modes = light ? LIGHT_MODES : DARK_MODES;
      const [target, targetSpeed, targetPulse] = modes[host.dataset.mode] || modes.idle;
      const ease = still.matches ? 1 : Math.min(1, dt * 5);
      colour = colour.map((c, i) => c + (target[i] - c) * ease);
      speed += (targetSpeed - speed) * ease;
      pulse += (targetPulse - pulse) * ease;
      if (still.matches) {
        audioTarget = 0;
        audioSmoothed = 0;
        speechPulse = 0;
        liveAudio = false;
        speechBoundaryLatched = false;
      } else {
        audioSmoothed = smoothAudioLevel(audioSmoothed, audioTarget, dt);
        speechPulse = decaySpeechPulse(speechPulse, dt);
      }
      const reduced = !shouldAnimateHudTelemetry(still.matches);
      const t = reduced ? 0 : now / 1000;
      if (!reduced) spin += dt * speed;
      const rgb = colour.map(Math.round).join(',');
      const mid = canvas.width / 2;
      const mode = host.dataset.mode || 'idle';
      const energy = liveAudioEnergy(now, mode);
      const reactive = energy > 0
        || (speechBoundaryLatched && mode === 'speaking' && !still.matches)
        || (liveAudio && (mode === 'listening' || mode === 'speaking') && !still.matches);
      const beat = still.matches
        ? 1
        : reactive
          ? 1 + pulse * (0.28 + energy * 1.35) * (Math.sin(t * 7) * 0.6 + Math.sin(t * 11.3) * 0.4)
          : 1 + pulse * (Math.sin(t * 7) * 0.6 + Math.sin(t * 11.3) * 0.4);
      const radius = canvas.width * 0.26 * beat;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';

      const glow = ctx.createRadialGradient(mid, mid, 0, mid, mid, radius * (1.5 + energy * 0.42));
      if (light) {
        glow.addColorStop(0, `rgba(${rgb},${0.28 + energy * 0.16})`);
        glow.addColorStop(0.22, `rgba(${rgb},${0.16 + energy * 0.1})`);
        glow.addColorStop(0.6, `rgba(${rgb},.05)`);
        glow.addColorStop(1, `rgba(${rgb},0)`);
      } else {
        glow.addColorStop(0, `rgba(235,252,255,${0.95})`);
        glow.addColorStop(0.16, `rgba(${rgb},${0.7 + energy * 0.22})`);
        glow.addColorStop(0.55, `rgba(${rgb},${0.12 + energy * 0.16})`);
        glow.addColorStop(1, `rgba(${rgb},0)`);
      }
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      drawHudTicks(mid, radius, rgb, light);
      drawSegmentedRings(mid, radius, rgb, light, energy);
      drawCornerBrackets(rgb, light);
      drawHudTelemetry(mid, radius, rgb, light, t, mode, reduced);

      const cos = Math.cos(spin);
      const sin = Math.sin(spin);
      for (let bucket = 0; bucket < PARTICLE_BUCKETS; bucket += 1) particleBuckets[bucket].length = 0;
      for (let i = 0; i < COUNT; i += 1) {
        const [x, y, z] = dots[i];
        const wave = 1 + pulse * (1.3 + energy * 0.9) * Math.sin(y * 7 + t * 5) * Math.cos(x * 5 - t * 3);
        const px = x * cos + z * sin;
        const pz = z * cos - x * sin;
        const depth = (pz + 1) / 2;
        const bucket = Math.min(PARTICLE_BUCKETS - 1, Math.floor(depth * PARTICLE_BUCKETS));
        particleBuckets[bucket].push(
          mid + px * radius * wave,
          mid + y * radius * wave,
          canvas.width * (0.002 + depth * 0.004)
        );
      }
      for (let bucket = 0; bucket < PARTICLE_BUCKETS; bucket += 1) {
        const particles = particleBuckets[bucket];
        if (!particles.length) continue;
        const depth = (bucket + 0.5) / PARTICLE_BUCKETS;
        ctx.fillStyle = `rgba(${rgb},${light ? 0.28 + depth * 0.7 : 0.15 + depth * 0.75})`;
        ctx.beginPath();
        for (let i = 0; i < particles.length; i += 3) {
          const px = particles[i];
          const py = particles[i + 1];
          const pr = particles[i + 2];
          ctx.moveTo(px + pr, py);
          ctx.arc(px, py, pr, 0, Math.PI * 2);
        }
        ctx.fill();
      }

      // Broken orbit arcs, each on its own tilt and direction
      ctx.lineWidth = Math.max(1, canvas.width * 0.006);
      [[1.22, 0.32, 0.4, 1], [1.34, 0.55, -0.9, -0.7], [1.45, 0.18, 1.9, 0.5]].forEach(([reach, flat, tilt, dir]) => {
        for (let k = 0; k < 3; k += 1) {
          const start = spin * dir * 1.6 + (k * Math.PI * 2) / 3;
          ctx.strokeStyle = `rgba(${rgb},${light ? 0.7 - k * 0.12 : 0.6 - k * 0.15})`;
          ctx.beginPath();
          ctx.ellipse(mid, mid, radius * (reach + energy * 0.04), radius * reach * flat, tilt + spin * 0.15 * dir, start, start + 1.3);
          ctx.stroke();
        }
      });

      drawWaveform(mid, radius, rgb, light, t, mode, energy, reactive);
      ctx.globalCompositeOperation = 'source-over';
    }

    function stopLoop() {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
    }

    function orbLoopPaused() {
      return orbDestroyed || document.hidden || still.matches || !cachedWidth || !orbIntersecting;
    }

    function loop(now) {
      frame = 0;
      if (orbDestroyed) return;
      if (orbLoopPaused()) {
        if (cachedWidth && !document.hidden) draw(now);
        return;
      }
      draw(now);
      frame = window.requestAnimationFrame(loop);
    }

    function startLoop() {
      if (orbDestroyed) return;
      stopLoop();
      syncCanvasMetrics();
      last = performance.now();
      if (!cachedWidth) return;
      if (document.hidden || !orbIntersecting) {
        draw(last);
        return;
      }
      if (still.matches) {
        resetAudioReactive();
        draw(last);
        return;
      }
      frame = window.requestAnimationFrame(loop);
    }

    function handleViewportChange() {
      if (orbDestroyed) return;
      syncCanvasMetrics();
      startLoop();
    }

    function handleOrbIntersection(entries) {
      if (orbDestroyed) return;
      const entry = entries[entries.length - 1];
      orbIntersecting = Boolean(entry && entry.isIntersecting);
      startLoop();
    }

    function destroyOrbLoop() {
      if (orbDestroyed) return;
      orbDestroyed = true;
      stopLoop();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      themeObserver.disconnect();
      modeObserver.disconnect();
      document.removeEventListener('visibilitychange', startLoop);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      if (typeof still.removeEventListener === 'function') still.removeEventListener('change', startLoop);
      else if (typeof still.removeListener === 'function') still.removeListener(startLoop);
    }

    function handlePageHide(event) {
      // bfcache / app-switch keeps the document alive, so only pause the loop.
      if (event?.persisted) {
        stopLoop();
        return;
      }
      destroyOrbLoop();
    }

    function handlePageShow(event) {
      if (orbDestroyed) return;
      if (event?.persisted || ((cachedWidth || canvas.clientWidth || host.clientWidth) && !still.matches)) {
        startLoop();
      }
    }

    document.addEventListener('visibilitychange', startLoop);
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(handleViewportChange);
      resizeObserver.observe(host);
      resizeObserver.observe(canvas);
    }
    if (typeof IntersectionObserver === 'function') {
      intersectionObserver = new IntersectionObserver(handleOrbIntersection, { threshold: 0 });
      intersectionObserver.observe(host);
    }
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    if (typeof still.addEventListener === 'function') still.addEventListener('change', startLoop);
    else if (typeof still.addListener === 'function') still.addListener(startLoop);
    const themeObserver = new MutationObserver(startLoop);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const modeObserver = new MutationObserver(startLoop);
    modeObserver.observe(host, { attributes: true, attributeFilter: ['data-mode'] });
    host.destroyOrbLoop = destroyOrbLoop;
    syncCanvasMetrics();
    startLoop();
  }
}
