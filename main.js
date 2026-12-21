const $ = id => document.getElementById(id);
const input = $("message"), send = $("send"), chat = $("chat"), chips = $("chips");
const voiceBtn = $("voice"), statusEl = $("status");
const KEY = "jarvis-history";

let history = load();
let voice = false;
try { voice = localStorage.getItem("jarvis-voice") === "on"; } catch {}
let busy = false;

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}

function save() {
  history = history.slice(-40);
  try { localStorage.setItem(KEY, JSON.stringify(history)); } catch {}
}

function greeting() {
  const hour = new Date().getHours();
  const part = hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 18 ? "afternoon" : "evening";
  return `Good ${part}, Sir. J.A.R.V.I.S. online, built by Ahmed. How may I assist?`;
}

function bubble(text, type) {
  const el = document.createElement("div");
  el.className = `msg ${type}`;
  el.textContent = text;
  if (type === "assistant") {
    const copy = document.createElement("button");
    copy.className = "copy";
    copy.textContent = "Copy";
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent = "Copied"; }
      catch { copy.textContent = "Copy failed"; }
    };
    el.append(copy);
  }
  chat.append(el);
  chat.scrollTop = chat.scrollHeight;
  return el;
}

function render() {
  chat.textContent = "";
  if (!history.length) bubble(greeting(), "assistant");
  history.forEach(m => bubble(m.content, m.role));
  chips.hidden = history.length > 0;
}

function speak(text) {
  if (!voice || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  const speech = new SpeechSynthesisUtterance(text);
  speech.lang = "en-GB";
  const british = speechSynthesis.getVoices().filter(v => v.lang.replace("_", "-") === "en-GB");
  const male = british.find(v => /daniel|arthur|male\b/i.test(v.name) && !/female/i.test(v.name));
  if (male || british[0]) speech.voice = male || british[0];
  speech.pitch = 0.85;
  speech.rate = 1.05;
  speechSynthesis.speak(speech);
}

function setBusy(value) {
  busy = value;
  send.disabled = value;
  $("clear").disabled = value;
  document.body.classList.toggle("thinking", value);
}

async function talk(retryText) {
  const message = (retryText || input.value).trim();
  if (!message || busy) return;

  chat.querySelectorAll(".error").forEach(e => e.remove());
  chips.hidden = true;
  input.value = "";
  setBusy(true);
  const mine = bubble(message, "user");
  const waiting = bubble("Thinking", "assistant pending");

  // iPhone only allows speech that starts from a tap
  if (voice && window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance(""));

  try {
    const result = await fetch("/.netlify/functions/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        message,
        history: history.slice(-10),
        time: new Date().toString()
      })
    });
    const data = await result.json().catch(() => ({}));
    if (!result.ok || !data.reply) {
      throw new Error(data.reply || `Server problem (${result.status}).`);
    }
    waiting.remove();
    history.push({ role: "user", content: message }, { role: "assistant", content: data.reply });
    save();
    bubble(data.reply, "assistant");
    speak(data.reply);
  } catch (error) {
    waiting.remove();
    mine.remove();
    const reason = error.name === "TimeoutError" ? "That took too long, Sir."
      : !navigator.onLine ? "You appear to be offline."
      : error.name === "TypeError" ? "I could not reach the server."
      : error.message;
    const box = bubble(reason, "error");
    const retry = document.createElement("button");
    retry.className = "copy";
    retry.textContent = "Retry";
    retry.onclick = () => talk(message);
    box.append(retry);
  } finally {
    setBusy(false);
  }
}

send.addEventListener("click", () => talk());
input.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.isComposing) talk();
});
chips.addEventListener("click", event => {
  if (event.target.tagName === "BUTTON") talk(event.target.textContent);
});

voiceBtn.hidden = !window.speechSynthesis;
voiceBtn.addEventListener("click", () => {
  voice = !voice;
  try { localStorage.setItem("jarvis-voice", voice ? "on" : "off"); } catch {}
  voiceBtn.textContent = voice ? "Voice on" : "Voice off";
  voiceBtn.setAttribute("aria-pressed", voice);
  if (voice) speak("Voice enabled, Sir.");
  else speechSynthesis.cancel();
});

$("clear").addEventListener("click", () => {
  if (!history.length) return;
  if (!confirm("Clear the whole conversation?")) return;
  history = [];
  save();
  window.speechSynthesis?.cancel();
  render();
});

function online() {
  statusEl.textContent = navigator.onLine ? "ONLINE" : "OFFLINE";
}
window.addEventListener("online", online);
window.addEventListener("offline", online);

if (voice && window.speechSynthesis) {
  voiceBtn.textContent = "Voice on";
  voiceBtn.setAttribute("aria-pressed", true);
}
window.speechSynthesis?.getVoices();

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Recognition) {
  const mic = $("mic");
  const listener = new Recognition();
  let listening = false;
  listener.lang = "en-GB";
  listener.interimResults = false;
  mic.hidden = false;
  mic.onclick = () => {
    if (listening) return listener.stop();
    if (busy) return;
    if (window.speechSynthesis) {
      speechSynthesis.cancel();
      if (voice) speechSynthesis.speak(new SpeechSynthesisUtterance(""));
    }
    try { listener.start(); } catch {}
  };
  listener.onstart = () => { listening = true; mic.textContent = "⏹"; };
  listener.onend = () => { listening = false; mic.textContent = "🎤"; };
  listener.onresult = event => talk(event.results[0][0].transcript);
  listener.onerror = () => bubble("I could not hear you, Sir. Check microphone access, or use the keyboard mic.", "error");
}

online();
render();
