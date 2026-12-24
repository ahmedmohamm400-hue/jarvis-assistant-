const THEME_STORAGE_KEY = 'jarvis_theme';
const $ = (id) => document.getElementById(id);

function readSavedLabTheme() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw !== null) {
      const saved = JSON.parse(raw);
      if (saved === 'light' || saved === 'dark') return saved;
    }
  } catch {
    /* ignore corrupt or unavailable storage */
  }
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function applyLabTheme(theme) {
  const safe = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = safe;
  document.body.dataset.theme = safe;
}

function syncLabThemeFromPreference() {
  applyLabTheme(readSavedLabTheme());
}

syncLabThemeFromPreference();

window.addEventListener('storage', (event) => {
  if (event.key === THEME_STORAGE_KEY || event.key === null) syncLabThemeFromPreference();
});

try {
  const colourScheme = window.matchMedia('(prefers-color-scheme: light)');
  const onSchemeChange = () => {
    try {
      if (localStorage.getItem(THEME_STORAGE_KEY) === null) syncLabThemeFromPreference();
    } catch {
      syncLabThemeFromPreference();
    }
  };
  if (typeof colourScheme.addEventListener === 'function') colourScheme.addEventListener('change', onSchemeChange);
  else if (typeof colourScheme.addListener === 'function') colourScheme.addListener(onSchemeChange);
} catch {
  /* matchMedia is optional */
}

let labAuthRequired = false;

async function syncLabAccessFromHealth() {
  try {
    const response = await fetch('/api/health');
    if (!response.ok) return;
    const data = await response.json();
    labAuthRequired = data?.authRequired === true;
    const passwordFields = $('password-fields');
    const passwordInput = $('password');
    if (passwordFields) passwordFields.hidden = !labAuthRequired;
    if (passwordInput) passwordInput.required = labAuthRequired;
  } catch {
    labAuthRequired = false;
  }
}

void syncLabAccessFromHealth();

$('f').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('send').disabled = true;
  $('status').textContent = 'Submitting…';
  try {
    const password = typeof $('password')?.value === 'string' ? $('password').value : '';
    if (labAuthRequired && !password) throw new Error('Enter the master password.');
    const headers = { 'Content-Type': 'application/json' };
    if (password) headers.Authorization = `Bearer ${password}`;
    const response = await fetch('/api/self-improve', {
      method: 'POST',
      headers,
      body: JSON.stringify({ request: $('request').value.trim() })
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401) {
      labAuthRequired = true;
      const passwordFields = $('password-fields');
      const passwordInput = $('password');
      if (passwordFields) passwordFields.hidden = false;
      if (passwordInput) {
        passwordInput.required = true;
        passwordInput.focus();
      }
      throw new Error('Authentication failed. Enter the master password and try again.');
    }
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
    $('status').textContent = 'Queued. Check the Actions tab on GitHub.';
    $('request').value = '';
  } catch (error) {
    $('status').textContent = error.message;
  } finally {
    if ($('password')) $('password').value = '';
    $('send').disabled = false;
  }
});
