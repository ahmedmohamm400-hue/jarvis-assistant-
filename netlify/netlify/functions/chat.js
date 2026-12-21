
exports.handler = async (event) => {
  try {
    const { message } = JSON.parse(event.body);

    const result = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${process.env.GROQ_API_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: "llama-3.3-70b-versatile",
          messages: [
            {
              role: "system",
              content: "You are J.A.R.V.I.S. Speak in refined British English. Address the user as Sir."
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
      body: JSON.stringify({ reply: "Server error" })
    };
  }
};
