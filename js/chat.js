// browser code (send button and robot click)
(() => {
  const log = document.getElementById("chat-log");
  const input = document.getElementById("chat-input");
  const box = document.getElementById("chat-box");

  function add(text) {
    const p = document.createElement("p");
    p.textContent = text;
    log.appendChild(p);
    log.scrollTop = log.scrollHeight;
  }

  async function send() {
    const question = input.value.trim();
    if (!question) return;
    add("You: " + question);
    input.value = "";
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question })
      });
      add("Bot: " + (await r.json()).answer);
    } catch {
      add("Bot: Cannot reach the server.");
    }
  }

  document.getElementById("chat-send").onclick = send;
  input.onkeydown = e => { if (e.key === "Enter") send(); };

  document.getElementById("robot-btn").onclick = () => {
    box.hidden = !box.hidden;
    if (!box.hidden) {
      if (!log.children.length) add("Bot: Hi! Ask me about CO2, water quality or vibration.");
      input.focus();
    }
  };
})();