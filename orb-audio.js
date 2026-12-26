/** Clamp a live audio or pulse value into the inclusive 0..1 range. */
export function clampAudioLevel(level) {
  const value = Number(level);
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function isByteTimeDomain(samples) {
  if (!samples || typeof samples.length !== 'number') return false;
  if (typeof Uint8Array === 'function' && samples instanceof Uint8Array) return true;
  return samples.BYTES_PER_ELEMENT === 1;
}

/**
 * Root-mean-square amplitude for AnalyserNode time-domain frames.
 * Byte frames are treated as unsigned 8-bit PCM centred on 128.
 * Float frames are treated as already-normalised -1..1 samples.
 */
export function computeRmsAmplitude(samples) {
  if (!samples || typeof samples.length !== 'number' || samples.length === 0) return 0;
  const byteDomain = isByteTimeDomain(samples);
  let sumSquares = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const raw = Number(samples[index]);
    const sample = byteDomain
      ? ((Number.isFinite(raw) ? raw : 128) - 128) / 128
      : (Number.isFinite(raw) ? raw : 0);
    sumSquares += sample * sample;
  }
  return Math.sqrt(sumSquares / samples.length);
}

/**
 * Map microphone RMS into a cinematic 0..1 HUD level.
 * Quiet noise below the floor stays at rest; louder speech eases toward full scale.
 */
export function normalizeRmsAmplitude(rms, options = {}) {
  const value = Number(rms);
  if (!Number.isFinite(value) || value <= 0) return 0;
  const floor = Number.isFinite(options.floor) ? Math.max(0, options.floor) : 0.012;
  const ceiling = Number.isFinite(options.ceiling) ? Math.max(floor + 0.001, options.ceiling) : 0.28;
  if (value <= floor) return 0;
  const scaled = (value - floor) / (ceiling - floor);
  return clampAudioLevel(scaled ** 0.72);
}

/**
 * Exponential attack/decay so the HUD follows speech without stepping.
 * Attack is intentionally faster than decay.
 */
export function smoothAudioLevel(current, target, dt, options = {}) {
  const from = clampAudioLevel(current);
  const to = clampAudioLevel(target);
  const step = Number(dt);
  if (!Number.isFinite(step) || step <= 0) return from;
  const rising = to > from;
  const attack = Number.isFinite(options.attack) ? Math.max(0.001, options.attack) : 0.045;
  const decay = Number.isFinite(options.decay) ? Math.max(0.001, options.decay) : 0.22;
  const tau = rising ? attack : decay;
  const alpha = 1 - Math.exp(-step / tau);
  return clampAudioLevel(from + (to - from) * alpha);
}

/** Stronger pulse on sentence edges, slightly softer on words, modest otherwise. */
export function speechBoundaryPulseStrength(event) {
  const name = String(event?.name || '').toLowerCase();
  if (name === 'sentence') return 1;
  if (name === 'word') return 0.74;
  return 0.58;
}

/** Raise the current speech pulse to at least the new boundary intensity. */
export function pulseSpeechBoundaryLevel(currentPulse, intensity) {
  return clampAudioLevel(Math.max(clampAudioLevel(currentPulse), clampAudioLevel(intensity)));
}

/** Smoothly release a speech-boundary pulse between words. */
export function decaySpeechPulse(pulse, dt, tau = 0.16) {
  const from = clampAudioLevel(pulse);
  const step = Number(dt);
  if (!Number.isFinite(step) || step <= 0) return from;
  const release = Number.isFinite(tau) ? Math.max(0.001, tau) : 0.16;
  return clampAudioLevel(from * Math.exp(-step / release));
}

export function prefersReducedMotion(mediaQueryList) {
  return Boolean(mediaQueryList && mediaQueryList.matches);
}

export function shouldEnableAudioReactiveMotion(reducedMotion) {
  return reducedMotion !== true;
}

/**
 * Keep speech-boundary reactive mode after the first onboundary event so a
 * pause longer than the live-audio hold decays to calm instead of jumping
 * back to the procedural waveform. Procedural fallback remains only when
 * onboundary has never fired for the current utterance.
 */
export function shouldHoldSpeechReactiveMode({
  liveAudio = false,
  speechBoundaryLatched = false,
  elapsedMs = 0,
  holdMs = 520,
  audioSmoothed = 0,
  speechPulse = 0
} = {}) {
  if (speechBoundaryLatched) return true;
  if (!liveAudio) return false;
  const elapsed = Number(elapsedMs);
  const hold = Number.isFinite(Number(holdMs)) ? Math.max(0, Number(holdMs)) : 520;
  if (Number.isFinite(elapsed) && elapsed > hold && clampAudioLevel(audioSmoothed) < 0.03 && clampAudioLevel(speechPulse) < 0.03) {
    return false;
  }
  return true;
}

export function resolveAudioContextConstructor(globalObject = globalThis) {
  if (!globalObject || typeof globalObject !== 'object') return null;
  if (typeof globalObject.AudioContext === 'function') return globalObject.AudioContext;
  if (typeof globalObject.webkitAudioContext === 'function') return globalObject.webkitAudioContext;
  return null;
}

export function webAudioMonitorAvailable({
  mediaDevices,
  AudioContextCtor
} = {}) {
  return Boolean(
    mediaDevices
    && typeof mediaDevices.getUserMedia === 'function'
    && typeof AudioContextCtor === 'function'
  );
}

function stopMediaTracks(stream) {
  const tracks = stream && typeof stream.getTracks === 'function' ? stream.getTracks() : [];
  for (const track of tracks) {
    try {
      if (track && typeof track.stop === 'function') track.stop();
    } catch {
      // Track shutdown must never throw into the voice session.
    }
  }
}

async function closeAudioContext(context) {
  if (!context) return;
  try {
    if (typeof context.suspend === 'function' && context.state !== 'closed') {
      await context.suspend();
    }
  } catch {
    // Suspend is best-effort; close still runs.
  }
  try {
    if (typeof context.close === 'function' && context.state !== 'closed') {
      await context.close();
    }
  } catch {
    // Closing a context that is already gone is safe to ignore.
  }
}

function disconnectNode(node) {
  if (!node || typeof node.disconnect !== 'function') return;
  try {
    node.disconnect();
  } catch {
    // Disconnected nodes can throw in some engines.
  }
}

const IDLE_MIC_MONITOR = Object.freeze({
  active: false,
  async stop() {}
});

export const MIC_AUDIO_RESUME_TIMEOUT_MS = 700;

function resumeMicAudioContext(context, timeoutMs, setTimeoutFn, clearTimeoutFn) {
  if (!context) return Promise.resolve(false);
  if (context.state === 'running') return Promise.resolve(true);
  if (typeof context.resume !== 'function') {
    return Promise.resolve(context.state === 'running');
  }
  let resumeTimer = null;
  return Promise.race([
    Promise.resolve(context.resume()).then(() => context.state === 'running', () => false),
    new Promise((resolve) => {
      resumeTimer = setTimeoutFn(() => resolve(false), timeoutMs);
    })
  ]).finally(() => {
    if (resumeTimer !== null) {
      try { clearTimeoutFn(resumeTimer); } catch { /* ignore */ }
    }
  });
}

/**
 * Optional microphone analyser for the HUD orb.
 * Always resolves. Missing APIs, denied permission, or reduced motion
 * return an idle session so SpeechRecognition is never blocked.
 */
export async function createMicAudioMonitor(options = {}) {
  const globalObject = options.globalObject || globalThis;
  const mediaDevices = options.mediaDevices === undefined
    ? globalObject?.navigator?.mediaDevices
    : options.mediaDevices;
  const AudioContextCtor = options.AudioContextCtor === undefined
    ? resolveAudioContextConstructor(globalObject)
    : options.AudioContextCtor;
  const reducedMotion = options.reducedMotion === true;
  const onLevel = typeof options.onLevel === 'function' ? options.onLevel : () => {};
  const requestFrame = typeof options.requestAnimationFrame === 'function'
    ? options.requestAnimationFrame
    : (typeof globalObject?.requestAnimationFrame === 'function'
      ? globalObject.requestAnimationFrame.bind(globalObject)
      : null);
  const cancelFrame = typeof options.cancelAnimationFrame === 'function'
    ? options.cancelAnimationFrame
    : (typeof globalObject?.cancelAnimationFrame === 'function'
      ? globalObject.cancelAnimationFrame.bind(globalObject)
      : null);
  const now = typeof options.now === 'function'
    ? options.now
    : () => (typeof globalObject?.performance?.now === 'function' ? globalObject.performance.now() : Date.now());
  const setTimeoutFn = typeof options.setTimeout === 'function'
    ? options.setTimeout
    : (typeof globalObject?.setTimeout === 'function' ? globalObject.setTimeout.bind(globalObject) : setTimeout);
  const clearTimeoutFn = typeof options.clearTimeout === 'function'
    ? options.clearTimeout
    : (typeof globalObject?.clearTimeout === 'function' ? globalObject.clearTimeout.bind(globalObject) : clearTimeout);
  const resumeTimeoutMs = Number.isFinite(Number(options.resumeTimeoutMs))
    ? Math.max(1, Number(options.resumeTimeoutMs))
    : MIC_AUDIO_RESUME_TIMEOUT_MS;
  const onSession = typeof options.onSession === 'function' ? options.onSession : null;

  if (
    reducedMotion
    || !shouldEnableAudioReactiveMotion(reducedMotion)
    || !webAudioMonitorAvailable({ mediaDevices, AudioContextCtor })
    || typeof requestFrame !== 'function'
  ) {
    return IDLE_MIC_MONITOR;
  }

  let stream = null;
  let context = null;
  let source = null;
  let analyser = null;
  let frame = 0;
  let stopped = false;
  let smoothed = 0;
  let lastTick = now();

  const stop = async () => {
    if (stopped && !stream && !context) return;
    stopped = true;
    if (frame && typeof cancelFrame === 'function') {
      try { cancelFrame(frame); } catch { /* ignore */ }
    }
    frame = 0;
    disconnectNode(source);
    disconnectNode(analyser);
    source = null;
    analyser = null;
    stopMediaTracks(stream);
    stream = null;
    const closing = context;
    context = null;
    await closeAudioContext(closing);
    try { onLevel(0); } catch { /* HUD updates must not break teardown */ }
  };

  try {
    stream = await mediaDevices.getUserMedia({ audio: true });
    if (stopped) {
      stopMediaTracks(stream);
      stream = null;
      return IDLE_MIC_MONITOR;
    }

    // Publish the live session before AudioContext.resume() so a cancelled or
    // overlapping start can still stop tracks if iOS leaves resume hanging.
    const session = { active: true, stop };
    if (onSession) {
      try { onSession(session); } catch { /* HUD registration must not keep the mic open */ }
    }
    if (stopped) {
      await stop();
      return IDLE_MIC_MONITOR;
    }

    context = new AudioContextCtor();
    const resumed = await resumeMicAudioContext(context, resumeTimeoutMs, setTimeoutFn, clearTimeoutFn);
    if (!resumed || stopped) {
      await stop();
      return IDLE_MIC_MONITOR;
    }

    analyser = context.createAnalyser();
    analyser.fftSize = Number.isFinite(options.fftSize) ? options.fftSize : 1024;
    analyser.smoothingTimeConstant = 0.28;
    source = context.createMediaStreamSource(stream);
    source.connect(analyser);

    const useFloat = typeof analyser.getFloatTimeDomainData === 'function';
    const floatFrame = useFloat ? new Float32Array(analyser.fftSize) : null;
    const byteFrame = useFloat ? null : new Uint8Array(analyser.fftSize);

    const tick = () => {
      frame = 0;
      if (stopped || !analyser) return;
      const stamp = now();
      const dt = Math.min(0.05, Math.max(0, (stamp - lastTick) / 1000));
      lastTick = stamp;
      let rms = 0;
      try {
        if (floatFrame) {
          analyser.getFloatTimeDomainData(floatFrame);
          rms = computeRmsAmplitude(floatFrame);
        } else if (byteFrame && typeof analyser.getByteTimeDomainData === 'function') {
          analyser.getByteTimeDomainData(byteFrame);
          rms = computeRmsAmplitude(byteFrame);
        }
      } catch {
        rms = 0;
      }
      smoothed = smoothAudioLevel(smoothed, normalizeRmsAmplitude(rms), dt || 0.016);
      try { onLevel(smoothed); } catch { /* keep the analyser loop alive */ }
      if (!stopped) frame = requestFrame(tick);
    };

    frame = requestFrame(tick);
    return session;
  } catch {
    await stop();
    return IDLE_MIC_MONITOR;
  }
}
