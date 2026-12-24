// Holographic particle orb. Reads the state main.js writes to data-mode.
const host = document.getElementById('assistant-orb');
if (host) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.className = 'orb-canvas';
  host.prepend(canvas);
  host.classList.add('has-canvas');
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // colour (r,g,b), spin speed, pulse strength
    const MODES = {
      idle: [[97, 217, 246], 0.25, 0.025], listening: [[140, 240, 255], 0.5, 0.09],
      thinking: [[169, 149, 255], 1.5, 0.05], researching: [[108, 157, 255], 1.1, 0.04],
      speaking: [[115, 222, 179], 0.6, 0.16], responding: [[97, 217, 246], 0.8, 0.09],
      alert: [[234, 193, 123], 0.4, 0.06], error: [[241, 138, 149], 0.3, 0.05]
    };
    const COUNT = 420;
    const dots = Array.from({ length: COUNT }, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / COUNT;
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.399963;
      return [Math.cos(a) * r, y, Math.sin(a) * r];
    });
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    let colour = [...MODES.idle[0]];
    let speed = MODES.idle[1];
    let pulse = MODES.idle[2];
    let spin = 0;
    let last = performance.now();
    let frame = 0;

    function draw(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const size = canvas.clientWidth;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      if (size && canvas.width !== Math.round(size * scale)) canvas.width = canvas.height = Math.round(size * scale);
      const [target, targetSpeed, targetPulse] = MODES[host.dataset.mode] || MODES.idle;
      const ease = Math.min(1, dt * 5);
      colour = colour.map((c, i) => c + (target[i] - c) * ease);
      speed += (targetSpeed - speed) * ease;
      pulse += (targetPulse - pulse) * ease;
      const t = still.matches ? 0 : now / 1000;
      if (!still.matches) spin += dt * speed;
      const rgb = colour.map(Math.round).join(',');
      const mid = canvas.width / 2;
      const beat = 1 + pulse * (Math.sin(t * 7) * 0.6 + Math.sin(t * 11.3) * 0.4);
      const radius = canvas.width * 0.3 * beat;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'lighter';

      const glow = ctx.createRadialGradient(mid, mid, 0, mid, mid, radius * 1.5);
      glow.addColorStop(0, 'rgba(235,252,255,.95)');
      glow.addColorStop(0.16, `rgba(${rgb},.7)`);
      glow.addColorStop(0.55, `rgba(${rgb},.12)`);
      glow.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const cos = Math.cos(spin);
      const sin = Math.sin(spin);
      for (let i = 0; i < COUNT; i += 1) {
        const [x, y, z] = dots[i];
        const wave = 1 + pulse * 1.3 * Math.sin(y * 7 + t * 5) * Math.cos(x * 5 - t * 3);
        const px = x * cos + z * sin;
        const pz = z * cos - x * sin;
        const depth = (pz + 1) / 2;
        ctx.fillStyle = `rgba(${rgb},${0.15 + depth * 0.75})`;
        ctx.beginPath();
        ctx.arc(mid + px * radius * wave, mid + y * radius * wave, canvas.width * (0.002 + depth * 0.004), 0, Math.PI * 2);
        ctx.fill();
      }

      // Broken orbit arcs, each on its own tilt and direction
      ctx.lineWidth = Math.max(1, canvas.width * 0.006);
      [[1.22, 0.32, 0.4, 1], [1.34, 0.55, -0.9, -0.7], [1.45, 0.18, 1.9, 0.5]].forEach(([reach, flat, tilt, dir]) => {
        for (let k = 0; k < 3; k += 1) {
          const start = spin * dir * 1.6 + (k * Math.PI * 2) / 3;
          ctx.strokeStyle = `rgba(${rgb},${0.6 - k * 0.15})`;
          ctx.beginPath();
          ctx.ellipse(mid, mid, radius * reach, radius * reach * flat, tilt + spin * 0.15 * dir, start, start + 1.3);
          ctx.stroke();
        }
      });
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
    if (typeof still.addEventListener === 'function') still.addEventListener('change', startLoop);
    else if (typeof still.addListener === 'function') still.addListener(startLoop);
    startLoop();
  }
}
