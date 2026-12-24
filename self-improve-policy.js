export const SELF_IMPROVE_ALLOWED_PATHS = new Set([
  'index.html', 'main.js', 'commands.js', 'voice-utils.js', 'memory-utils.js', 'style.css'
]);

function assertAllowedPath(path) {
  if (!SELF_IMPROVE_ALLOWED_PATHS.has(path) || path.includes('..') || path.startsWith('/')) {
    throw new Error(`The patch attempted to modify a protected or unsupported path: ${path || 'unknown'}`);
  }
}

export function validatePatchEnvelope(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The model response must be a JSON object.');
  const summary = typeof value.summary === 'string'
    ? value.summary.trim().split(String.fromCharCode(10)).join(' ').split(String.fromCharCode(13)).join(' ').slice(0, 500)
    : '';
  const patch = typeof value.patch === 'string' ? value.patch : '';
  if (!summary || !patch || patch.length > 60_000) throw new Error('The model did not return a bounded change summary and patch.');
  const lines = patch.split(String.fromCharCode(10));
  const pathLines = lines.filter((line) => line.startsWith('diff --git a/'));
  if (!pathLines.length || pathLines.length > 6) throw new Error('The patch must modify between one and six permitted application files.');
  const paths = pathLines.map((line) => {
    const parts = line.slice('diff --git a/'.length).split(' b/');
    if (parts.length !== 2 || parts[0] !== parts[1]) throw new Error('Renames and mismatched patch paths are not permitted.');
    assertAllowedPath(parts[0]);
    return parts[0];
  });
  for (const line of lines) {
    if (line === '--- /dev/null' || line === '+++ /dev/null') throw new Error('File creation and deletion are not permitted.');
    if (line.startsWith('--- a/')) assertAllowedPath(line.slice(6));
    if (line.startsWith('+++ b/')) assertAllowedPath(line.slice(6));
  }
  for (const marker of ['new file mode', 'deleted file mode', 'old mode', 'new mode', 'rename from', 'rename to', 'GIT binary patch', 'Binary files']) {
    if (patch.includes(marker)) throw new Error('Binary files, mode changes, renames and file creation/deletion are not permitted.');
  }
  return { summary, patch, paths };
}

export function validateAddedLines(diff) {
  const additions = String(diff).split(String.fromCharCode(10))
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .map((line) => line.slice(1));
  if (additions.length > 1800) throw new Error('The proposed change is too large for autonomous application.');
  for (const line of additions) {
    const compact = line.split(' ').join('').split(String.fromCharCode(9)).join('');
    if (compact.includes('eval(') || compact.includes('newFunction(') || compact.includes('Function(')
      || compact.includes("setTimeout('") || compact.includes('setTimeout("')
      || compact.includes("setInterval('") || compact.includes('setInterval("')
      || compact.includes('setTimeout(`') || compact.includes('setInterval(`')) {
      throw new Error('The proposed change contains prohibited dynamic code execution.');
    }
    if (line.includes('document.cookie') || line.includes('navigator.sendBeacon')) {
      throw new Error('The proposed change contains prohibited browser credential or background data access.');
    }
    if (line.includes('XMLHttpRequest') || line.includes('WebSocket') || line.includes('EventSource') || line.includes('RTCPeerConnection') || line.includes('WebTransport') || line.includes('importScripts') || line.includes('serviceWorker.register')) throw new Error('The proposed change contains an unapproved network transport.');
    const protectedDataPaths = ['fetch(', 'talk(', 'self-improve-password', 'Authorization', 'conversationHistory', 'state.memories', 'localStorage', 'storage.get', 'memories:', 'history:'];
    if (protectedDataPaths.some((marker) => compact.includes(marker.split(' ').join('')))) {
      throw new Error('The proposed change touches a protected chat, memory, credential or network data path.');
    }
    if (compact.includes('import(')) throw new Error('The proposed change contains prohibited dynamic module loading.');
    if (compact.includes('innerHTML=') || compact.includes('outerHTML=') || compact.includes('insertAdjacentHTML') || compact.includes('document.write(')) {
      throw new Error('The proposed change contains unsafe HTML injection.');
    }
    if (line.toLowerCase().includes('<script') || line.toLowerCase().includes('javascript:') || compact.includes("createElement('script')") || compact.includes('createElement("script")')) {
      throw new Error('New inline scripts and javascript: URLs are not permitted.');
    }
    if (/ on[a-z]+ *=/i.test(line)) throw new Error('The proposed change contains inline HTML event handlers.');
    if (line.includes('https://') || line.includes('http://') || line.includes("'//") || line.includes('"//') || line.includes('url(//') || line.includes('@import')) {
      throw new Error('The proposed change contains a new external network destination.');
    }
    if (/(window|globalThis|self|document)\s*\[|location\s*[.=\[]|<(form|iframe|meta|object|embed|base)\b|lab\.(html|js)/i.test(line)) {
      throw new Error('The proposed change contains an indirect access or navigation mechanism.');
    }
    if (line.includes('process.env')) throw new Error('The proposed change contains server environment access in client code.');
    if (compact.includes('window.open(') || compact.includes('location.href') || compact.includes('document.location') || compact.includes('createElement("iframe")') || compact.includes("createElement('iframe')") || compact.includes('createElement("img")') || compact.includes("createElement('img')") || compact.includes('createElement("video")') || compact.includes("createElement('video')") || compact.includes('createElement("audio")') || compact.includes("createElement('audio')") || compact.includes('newImage(') || compact.includes('newAudio(') || compact.includes('srcset=')) {
      throw new Error('The proposed change contains an unapproved external-navigation or remote-resource mechanism.');
    }

  }
  return { addedLines: additions.length };
}
