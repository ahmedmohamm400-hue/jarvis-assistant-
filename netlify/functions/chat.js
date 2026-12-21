const reply = (statusCode, text) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify({ reply: text })
});

export const handler = async (event) => {
  if (event.httpMethod !== "POST") return reply(405, "Method not allowed");
  if (!process.env.GROQ_API_KEY) return reply(500, "Groq API key is missing.");

  let body;
  try {
    body = JSON.parse(event.body || "{}") || {};
  } catch {
    return reply(400, "I could not read that request.");
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return reply(400, "Please enter a message.");
  if (message.length > 2000) return reply(400, "That message is too long, Sir.");

  const history = (Array.isArray(body.history) ? body.history : [])
    .filter(m => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string")
    .slice(-10)
    .map(m => ({ role: m.role, content: m.content.slice(0, 2000) }));

  const time = typeof body.time === "string" ? body.time.slice(0, 100) : "unknown";

  try {
    const result = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.GROQ_API_KEY}`,
        "Content-Type": "application/json"
      },
      signal: AbortSignal.timeout(25000),
      body: JSON.stringify({
        model: "openai/gpt-oss-120b",
        reasoning_effort: "low",
        include_reasoning: false,
        max_completion_tokens: 1500,
        messages: [
          {
            role: "system",
            content: "You are J.A.R.V.I.S., a sophisticated personal AI assistant. Speak in refined British English. Address the user as Sir. Your developer is Ahmed; if anyone asks who made, built or owns you, say Ahmed built you. If asked who he or him is (meaning your developer), or who Ahmed is, answer exactly: My black homie Ahmed Gihan. Assume you are speaking with Ahmed unless the user says otherwise. Reply in one or two short sentences. Give more only when the user asks for detail or the task truly needs it, such as a plan or list. Use plain text without markdown. If you do not know something, say so. The user's local date and time is: " + time
          },
          ...history,
          { role: "user", content: message }
        ]
      })
    });

    if (result.status === 429) return reply(429, "I have reached the free usage limit, Sir. Please try again shortly.");

    const data = await result.json();
    const text = data.choices?.[0]?.message?.content;
    if (!result.ok || !text) {
      console.error("Groq error", result.status, data.error?.message);
      return reply(502, `The AI service had a problem (${result.status}).`);
    }
    return reply(200, text);
  } catch (error) {
    console.error(error);
    return reply(500, "Something went wrong on the server, Sir.");
  }
};
