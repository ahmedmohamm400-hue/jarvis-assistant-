// Holographic particle orb. Reads the state main.js writes to data-mode.
const host = document.getElementById('assistant-orb');
if (host) {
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
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    let spin = 0;
    let last = performance.now();
    let frame = 0;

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

    function drawHudTicks(mid, radius, rgb, light) {
      const ticks = 48;
      ctx.lineWidth = Math.max(1, canvas.width * 0.004);
      for (let i = 0; i < ticks; i += 1) {
        const angle = (i / ticks) * Math.PI * 2 + spin * 0.15;
        const heading = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        if (heading > Math.PI * 0.38 && heading < Math.PI * 0.62) continue;
        const outer = radius * 1.72;
        const inner = outer - (i % 4 === 0 ? radius * 0.16 : radius * 0.08);
        ctx.strokeStyle = `rgba(${rgb},${light ? 0.72 : i % 4 === 0 ? 0.7 : 0.32})`;
        ctx.beginPath();
        ctx.moveTo(mid + Math.cos(angle) * inner, mid + Math.sin(angle) * inner);
        ctx.lineTo(mid + Math.cos(angle) * outer, mid + Math.sin(angle) * outer);
        ctx.stroke();
      }
    }

    function drawSegmentedRings(mid, radius, rgb, light) {
      const rings = [
        [1.18, 10, 0.42, 1],
        [1.38, 14, 0.28, -0.7],
        [1.56, 8, 0.55, 0.45]
      ];
      rings.forEach(([reach, segments, gap, dir], ringIndex) => {
        const ringRadius = radius * reach;
        ctx.lineWidth = Math.max(1.2, canvas.width * (ringIndex === 0 ? 0.008 : 0.005));
        for (let i = 0; i < segments; i += 1) {
          const start = spin * dir + (i * Math.PI * 2) / segments;
          const sweep = ((Math.PI * 2) / segments) * (1 - gap);
          ctx.strokeStyle = `rgba(${rgb},${light ? 0.78 - ringIndex * 0.12 : 0.62 - ringIndex * 0.12})`;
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

    function drawWaveform(mid, radius, rgb, light, t, mode) {
      if (mode !== 'listening' && mode !== 'speaking') return;
      const bars = 18;
      const width = radius * 1.15;
      const left = mid - width / 2;
      const base = mid + radius * 1.22;
      const barWidth = width / (bars * 1.55);
      ctx.fillStyle = `rgba(${rgb},${light ? 0.82 : 0.7})`;
      for (let i = 0; i < bars; i += 1) {
        const wave = still.matches ? 0.45 : 0.28 + Math.abs(Math.sin(t * (mode === 'speaking' ? 9 : 6) + i * 0.55)) * 0.72;
        const height = radius * 0.28 * wave;
        ctx.fillRect(left + i * (barWidth * 1.55), base - height, barWidth, height);
      }
    }

    function draw(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const size = canvas.clientWidth;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      if (size && canvas.width !== Math.round(size * scale)) canvas.width = canvas.height = Math.round(size * scale);
      const light = isLightTheme();
      const modes = light ? LIGHT_MODES : DARK_MODES;
      const [target, targetSpeed, targetPulse] = modes[host.dataset.mode] || modes.idle;
      const ease = still.matches ? 1 : Math.min(1, dt * 5);
      colour = colour.map((c, i) => c + (target[i] - c) * ease);
      speed += (targetSpeed - speed) * ease;
      pulse += (targetPulse - pulse) * ease;
      const t = still.matches ? 0 : now / 1000;
      if (!still.matches) spin += dt * speed;
      const rgb = colour.map(Math.round).join(',');
      const mid = canvas.width / 2;
      const beat = 1 + pulse * (Math.sin(t * 7) * 0.6 + Math.sin(t * 11.3) * 0.4);
      const radius = canvas.width * 0.26 * beat;
      const mode = host.dataset.mode || 'idle';

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';

      const glow = ctx.createRadialGradient(mid, mid, 0, mid, mid, radius * 1.5);
      if (light) {
        glow.addColorStop(0, `rgba(${rgb},.28)`);
        glow.addColorStop(0.22, `rgba(${rgb},.16)`);
        glow.addColorStop(0.6, `rgba(${rgb},.05)`);
        glow.addColorStop(1, `rgba(${rgb},0)`);
      } else {
        glow.addColorStop(0, 'rgba(235,252,255,.95)');
        glow.addColorStop(0.16, `rgba(${rgb},.7)`);
        glow.addColorStop(0.55, `rgba(${rgb},.12)`);
        glow.addColorStop(1, `rgba(${rgb},0)`);
      }
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      drawHudTicks(mid, radius, rgb, light);
      drawSegmentedRings(mid, radius, rgb, light);
      drawCornerBrackets(rgb, light);

      const cos = Math.cos(spin);
      const sin = Math.sin(spin);
      for (let i = 0; i < COUNT; i += 1) {
        const [x, y, z] = dots[i];
        const wave = 1 + pulse * 1.3 * Math.sin(y * 7 + t * 5) * Math.cos(x * 5 - t * 3);
        const px = x * cos + z * sin;
        const pz = z * cos - x * sin;
        const depth = (pz + 1) / 2;
        ctx.fillStyle = `rgba(${rgb},${light ? 0.28 + depth * 0.7 : 0.15 + depth * 0.75})`;
        ctx.beginPath();
        ctx.arc(mid + px * radius * wave, mid + y * radius * wave, canvas.width * (0.002 + depth * 0.004), 0, Math.PI * 2);
        ctx.fill();
      }

      // Broken orbit arcs, each on its own tilt and direction
      ctx.lineWidth = Math.max(1, canvas.width * 0.006);
      [[1.22, 0.32, 0.4, 1], [1.34, 0.55, -0.9, -0.7], [1.45, 0.18, 1.9, 0.5]].forEach(([reach, flat, tilt, dir]) => {
        for (let k = 0; k < 3; k += 1) {
          const start = spin * dir * 1.6 + (k * Math.PI * 2) / 3;
          ctx.strokeStyle = `rgba(${rgb},${light ? 0.7 - k * 0.12 : 0.6 - k * 0.15})`;
          ctx.beginPath();
          ctx.ellipse(mid, mid, radius * reach, radius * reach * flat, tilt + spin * 0.15 * dir, start, start + 1.3);
          ctx.stroke();
        }
      });

      drawWaveform(mid, radius, rgb, light, t, mode);
      ctx.globalCompositeOperation = 'source-over';
    }

    function stopLoop() {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
    }

    function loop(now) {
      frame = 0;
      if (document.hidden || still.matches) {
        draw(now);
        return;
      }
      draw(now);
      frame = window.requestAnimationFrame(loop);
    }

    function startLoop() {
      stopLoop();
      last = performance.now();
      if (document.hidden) {
        draw(last);
        return;
      }
      if (still.matches) {
        draw(last);
        return;
      }
      frame = window.requestAnimationFrame(loop);
    }

    document.addEventListener('visibilitychange', startLoop);
    window.addEventListener('resize', startLoop);
    if (typeof still.addEventListener === 'function') still.addEventListener('change', startLoop);
    else if (typeof still.addListener === 'function') still.addListener(startLoop);
    const themeObserver = new MutationObserver(startLoop);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const modeObserver = new MutationObserver(startLoop);
    modeObserver.observe(host, { attributes: true, attributeFilter: ['data-mode'] });
    startLoop();
  }
}
