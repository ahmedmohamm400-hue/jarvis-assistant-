
const input = document.getElementById("message");
const response = document.getElementById("response");
const send = document.getElementById("send");

function talk() {
  const command = input.value.trim();

  if (!command) return;

  response.textContent =
    "Certainly, Sir. You said: " + command;

  input.value = "";
}

send.addEventListener("click", talk);

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter") talk();
});
