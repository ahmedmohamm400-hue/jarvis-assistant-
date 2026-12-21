export default async (request) => {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  try {
    const { message } = await request.json();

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
              content: "You are J.A.R.V.I.S., a sophisticated British AI assistant. Address the user as Sir."
            },
            { role: "user", content: message }
          ]
        })
      }
    );

    const data = await result.json();

    return new Response(
      JSON.stringify({
        reply: data.choices?.[0]?.message?.content || "I encountered an error."
      }),
      {
        headers: { "Content-Type": "application/json" },
        status: result.ok ? 200 : 502
      }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: "AI connection failed." }),
      { status: 500 }
    );
  }
};
