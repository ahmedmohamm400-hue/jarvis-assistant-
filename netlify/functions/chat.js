export const handler = async (event) => {
  try {
    if (event.httpMethod !== "POST") {
      return {
        statusCode: 405,
        body: JSON.stringify({ reply: "Method not allowed" })
      };
    }

    if (!process.env.GROQ_API_KEY) {
      return {
        statusCode: 500,
        body: JSON.stringify({ reply: "Groq API key is missing." })
      };
    }

    const { message } = JSON.parse(event.body || "{}");

    if (!message) {
      return {
        statusCode: 400,
        body: JSON.stringify({ reply: "Please enter a message." })
      };
    }

    const result = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${process.env.GROQ_API_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: "openai/gpt-oss-120b",
          messages: [
            {
              role: "system",
              content: "You are J.A.R.V.I.S., a sophisticated personal AI assistant. Speak in refined British English. Address the user as Sir."
            },
            { role: "user", content: message }
          ]
        })
      }
    );

    const data = await result.json();

    return {
      statusCode: result.ok ? 200 : result.status,
      body: JSON.stringify({
        reply: data.choices?.[0]?.message?.content || data.error?.message || "AI error"
      })
    };

  } catch (error) {
    return {
      statusCode: 500,
      body: JSON.stringify({ reply: "Server error: " + error.message })
    };
  }
};
