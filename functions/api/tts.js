import { isRateLimited } from "../../lib/rate-limit.js";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_TEXT_CHARS = 3_500;
const SPEECH_TIMEOUT_MS = 22_000;
const VOICE_ID = "JBFqnCBsd6RMkjVDRZzb";

const json = (payload, status = 200) => new Response(JSON.stringify(payload), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  }
});

export async function onRequestPost({ request, env = {} }) {
  try {
    const origin = request.headers.get("Origin");
    if (origin) {
      try {
        if (new URL(origin).origin !== new URL(request.url).origin) {
          return json({ error: "This endpoint only accepts requests from the J.A.R.V.I.S. website." }, 403);
        }
      } catch {
        return json({ error: "Invalid request origin." }, 403);
      }
    }

    if (await isRateLimited({ request, env }, "tts")) return json({ error: "Too many requests. Please wait a minute." }, 429);

    if (!(request.headers.get("Content-Type") || "").toLowerCase().includes("application/json")) {
      return json({ error: "Please send the request as JSON." }, 415);
    }
    const declaredLength = Number(request.headers.get("Content-Length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return json({ error: "The speech request is too large." }, 413);
    }

    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
      return json({ error: "The speech request is too large." }, 413);
    }

    let body;
    try { body = JSON.parse(rawBody); }
    catch { return json({ error: "Invalid request body." }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "The request must be a JSON object." }, 400);
    }

    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return json({ error: "There is no text to speak." }, 400);
    if (text.length > MAX_TEXT_CHARS) return json({ error: "Please shorten the text before requesting speech." }, 413);
    if (!env.ELEVENLABS_API_KEY) return json({ error: "Premium voice is not configured." }, 503);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SPEECH_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}?output_format=mp3_44100_128`, {
        method: "POST",
        headers: {
          "xi-api-key": env.ELEVENLABS_API_KEY,
          "Content-Type": "application/json",
          "Accept": "audio/mpeg"
        },
        body: JSON.stringify({
          text,
          model_id: "eleven_turbo_v2_5",
          voice_settings: {
            stability: 0.52,
            similarity_boost: 0.78,
            style: 0.15,
            use_speaker_boost: true
          }
        }),
        signal: controller.signal
      });
    } catch (error) {
      if (error?.name === "AbortError") return json({ error: "Voice generation timed out. Please try again." }, 504);
      return json({ error: "The voice service is temporarily unreachable." }, 502);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const status = response.status === 429 ? 503 : 502;
      return json({
        error: response.status === 429
          ? "The voice service is busy. Please try again shortly."
          : "The voice service could not generate speech."
      }, status);
    }
    if (!response.body) return json({ error: "The voice service returned no audio." }, 502);

    return new Response(response.body, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer"
      }
    });
  } catch {
    return json({ error: "The speech service could not complete the request." }, 500);
  }
}
