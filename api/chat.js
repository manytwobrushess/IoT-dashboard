//server code (talks to Supabase and the AI)
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const question = String(req.body?.question || "").slice(0, 300);
  if (!question) return res.status(400).json({ answer: "Please type a question." });

  try {
    const data = {};
    for (const view of ["v_co2", "v_water", "v_vibration"]) {
      const r = await fetch(
        `${process.env.https://engzgfhedemnalnbxkgc.supabase.co}/rest/v1/${view}?select=*&order=ts.desc&limit=1000`,
        { headers: { apikey: process.env.sb_publishable_zgIO8QRE2Q1WeWl7dTNO9Q_Bs0Q5t_o} }
      );
      if (!r.ok) throw new Error(`Supabase ${r.status}`);
      const rows = await r.json();

      const stats = {};
      for (const col of Object.keys(rows[0] || {})) {
        const v = rows.map(x => x[col]).filter(n => typeof n === "number");
        if (v.length) stats[col] = {
          min: Math.min(...v), max: Math.max(...v),
          avg: v.reduce((a, b) => a + b, 0) / v.length
        };
      }
      data[view] = { rowsUsed: rows.length, stats, latest: rows.slice(0, 20) };
    }

    const system = `You are the assistant for an IoT dashboard (vibration, CO2, water quality).
1. For readings or trends, use ONLY the DATA below and never guess. If it is missing, say it is not in the dashboard. Statistics cover only the recent rows used, not all history. Show times in Malaysia time (UTC+8).
2. For related IoT or sensor questions, start with "General info, not from dashboard:".
3. For unrelated questions, say you can only help with this IoT system.
DATA: ${JSON.stringify(data)}`;

    const ai = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: "claude-haiku-5-5",
        max_tokens: 500,
        system,
        messages: [{ role: "user", content: question }]
      })
    });
    if (!ai.ok) throw new Error(`AI ${ai.status}`);
    const out = await ai.json();
    res.json({ answer: out.content.find(c => c.type === "text")?.text || "No answer." });
  } catch (e) {
    console.error(e);
    res.status(500).json({ answer: "Sorry, something went wrong." });
  }
}