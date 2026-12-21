export const handler = async (event) => {
  try {
    if (event.httpMethod !== "POST") return { statusCode: 405, body: JSON.stringify({ reply: "Method not allowed" }) };
    if (!process.env.GROQ_API_KEY) return { statusCode: 500, body: JSON.stringify({ reply: "Groq API key is missing." }) };
    const { message, memories = [] } = JSON.parse(event.body || "{}");
    if (!message) return { statusCode: 400, body: JSON.stringify({ reply: "Please enter a message." }) };
    const memoryContext = Array.isArray(memories) ? memories.filter(x => typeof x === "string").slice(-20).join("\n") : "";
    const result = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${process.env.GROQ_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-oss-120b",
        messages: [
          { role: "system", content: `You are J.A.R.V.I.S., a composed, highly capable personal AI assistant. Speak in refined British English, address the user as Sir naturally but not in every sentence, and be concise, precise and discreet. Distinguish facts from assumptions. Never claim to have accessed email, calendars, live websites, weather, reminders or external accounts unless the user has supplied that information in this conversation. The following notes are user-controlled local memories; use them only when relevant:\n${memoryContext || "No saved notes."}` },
          { role: "user", content: message }
        ]
      })
    });
    const data = await result.json();
    return { statusCode: result.ok ? 200 : result.status, body: JSON.stringify({ reply: data.choices?.[0]?.message?.content || data.error?.message || "AI error" }) };
  } catch (error) {
    return { statusCode: 500, body: JSON.stringify({ reply: "Server error: " + error.message }) };
  }
};
