const $ = (id) => document.getElementById(id);
$('f').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('send').disabled = true;
  $('status').textContent = 'Submitting…';
  try {
    const response = await fetch('/api/self-improve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${$('password').value}` },
      body: JSON.stringify({ request: $('request').value.trim() })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
    $('status').textContent = 'Queued. Check the Actions tab on GitHub.';
    $('request').value = '';
  } catch (error) {
    $('status').textContent = error.message;
  } finally {
    $('password').value = '';
    $('send').disabled = false;
  }
});
