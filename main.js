
const input = document.getElementById("message");
const response = document.getElementById("response");
const send = document.getElementById("send");

async function talk() {
  const message = input.value.trim();
  if (!message) return;

  response.textContent = "Thinking...";

  try {
    const result = await fetch("/.netlify/functions/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message })
    });

    const data = await result.json();
    response.textContent = data.reply || "Something went wrong.";
  } catch {
    response.textContent = "Connection error.";
  }

  input.value = "";
}

send.addEventListener("click", talk);

input.addEventListener("keydown", event => {
  if (event.key === "Enter") talk();
});
