let rows = [];            // all readings currently loaded {device, sensor_type, ts, data, rssi}
let health = null;        // from the db_health() function in health.sql (storage + hours per day)
const charts = {};

async function loadRows() {
  if (SB_URL.includes("YOUR-PROJECT")) { setDb(false, "Database: set URL + key in js/core.js"); return; }
  const hours = +$("range").value;
  const since = hours ? new Date(Date.now() - hours * 3600e3).toISOString() : null;
  const out = [];
  const page = 1000;
  try {
    for (let offset = 0; ; offset += page) {
      let url = `${SB_URL}/rest/v1/readings?select=device,sensor_type,ts,data,rssi&order=ts.asc&limit=${page}&offset=${offset}`;
      if (since) url += `&ts=gte.${encodeURIComponent(since)}`;
      const r = await fetch(url, { headers: sbHeaders() });
      if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 120));
      const batch = await r.json();
      out.push(...batch);
      setDb(true, `Database: loading ${out.length}…`);
      if (batch.length < page) break;
    }
    rows = out;
    setDb(true, `Database: ${rows.length.toLocaleString()} readings`);
    health = await loadHealth();
    renderAll();
  } catch (e) {
    setDb(false, "Database error");
    log("Load failed: " + e.message);
  }
}

async function loadHealth() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/db_health`, { method: "POST", headers: sbHeaders(), body: "{}" });
    return r.ok ? await r.json() : null;      // null if health.sql hasn't been run yet
  } catch { return null; }
}

/* ---------------- Rendering ---------------- */
const num = v => (v === null || v === undefined || v === "" || isNaN(+v)) ? null : +v;
const byDevice = d => rows.filter(r => r.device === d);
const GAP_MS = 30 * 60 * 1000;   // no data for 30 min = break the line (between collection sessions)
function withGaps(points) {
  const out = [];
  for (const p of points) {
    const prev = out.at(-1);
    if (prev && p.x - prev.x > GAP_MS) out.push({ x: prev.x + 1, y: null });
    out.push(p);
  }
  return out;
}
const fmt = v => (num(v) === null ? "–" : Math.round(+v * 10) / 10);
const series = (device, field, fallbackColor, gaps = true) => ({
  label: DEVICES[device]?.label || device,
  data: (pts => gaps ? withGaps(pts) : pts)(byDevice(device).map(r => ({ x: Date.parse(r.ts), y: num(r.data?.[field]) })).filter(p => p.y !== null)),
  borderColor: DEVICES[device]?.color || fallbackColor,
  backgroundColor: DEVICES[device]?.color || fallbackColor,
});

Chart.defaults.color = "#8b97b5";
Chart.defaults.borderColor = "#25314f";
Chart.defaults.font.family = "system-ui,-apple-system,Segoe UI,Roboto,sans-serif";

function lineChart(id, datasets, opts = {}) {
  const cfg = {
    type: opts.type || "line",
    data: { datasets: datasets.map(d => ({ pointRadius: 0, borderWidth: 1.6, tension: 0, ...d })) },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, parsing: false, normalized: true,
      interaction: { mode: "nearest", axis: "x", intersect: false },
      plugins: {
        legend: { labels: { boxWidth: 10, boxHeight: 10 } },
        decimation: { enabled: false },
      },
      scales: {
        x: { type: "time", time: { tooltipFormat: "dd MMM HH:mm" }, grid: { display: false } },
        y: { beginAtZero: !!opts.zero, grid: { color: "#1c2642" } },
      },
    },
  };
  if (charts[id]) { charts[id].data = cfg.data; charts[id].update("none"); }
  else charts[id] = new Chart($(id), cfg);
}

function renderCards() {
  const html = Object.entries(DEVICES).map(([dev, meta]) => {
    const last = byDevice(dev).at(-1);
    if (!last) return `<div class="card"><h3>${meta.label}</h3><div class="stat">No data in this range</div></div>`;
    const d = last.data || {};
    const ageMin = (Date.now() - Date.parse(last.ts)) / 60000;
    const age = ageMin < 60 ? `${Math.round(ageMin)} min ago` : `${(ageMin / 60).toFixed(1)} h ago`;
    let big = "", kv = "";
    if (meta.type === "co2") {
      big = `${fmt(d.co2)}<span class="unit">ppm</span>`;
      kv = `<span>Temp</span><b>${fmt(d.temperature)} °C</b><span>Humidity</span><b>${fmt(d.humidity)} %</b><span>Pressure</span><b>${fmt(d.pressure)} hPa</b>`;
    } else if (meta.type === "water") {
      big = `${fmt(d.probe1_temp_C)}<span class="unit">°C</span>`;
      kv = `<span>Probe 1 raw</span><b>${fmt(d.probe1_val1_raw)} / ${fmt(d.probe1_val2_raw)}</b><span>Probe 2 raw</span><b>${fmt(d.probe2_val_raw)}</b><span>Probe 3 raw</span><b>${fmt(d.probe3_val_raw)}</b><span>Battery</span><b>${fmt(d.BatV)} V</b>`;
    } else {
      big = `${fmt(d.vib_count)}<span class="unit">vibrations</span>`;
      kv = `<span>Alarm</span><b>${d.Alarm ?? "–"}</b><span>Work</span><b>${fmt(d.work_min)} min</b><span>Battery</span><b>${fmt(d.BatV)} V</b>`;
    }
    return `<div class="card" style="border-top:3px solid ${meta.color}">
      <h3>${meta.label}<span class="${ageMin > 120 ? "stale" : ""}">${age}</span></h3>
      <div class="big">${big}</div><div class="kv">${kv}<span>Signal</span><b>${last.rssi ?? "–"} dBm</b></div></div>`;
  }).join("");
  $("cards").innerHTML = html;
}

function renderCoverage() {
  let labels, vals;
  if (health?.days?.length) {                       // accurate: real collected hours (health.sql)
    const hours = +$("range").value;
    const since = hours ? new Date(Date.now() - hours * 3600e3).toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" }) : "";
    const days = health.days.filter(d => d.day >= since);
    labels = days.map(d => d.day);
    vals = days.map(d => +(+d.hours).toFixed(1));
  } else {                                          // fallback: clock hours that had any data
    const days = {};
    for (const r of rows) {
      const t = new Date(r.ts);
      const day = t.toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });
      const hour = t.toLocaleString("en-GB", { timeZone: "Asia/Kuala_Lumpur", hour: "2-digit", hour12: false });
      (days[day] ||= new Set()).add(hour);
    }
    labels = Object.keys(days).sort();
    vals = labels.map(d => days[d].size);
  }
  const cfg = {
    type: "bar",
    data: { labels, datasets: [{ label: "Hours collected", data: vals,
      backgroundColor: vals.map(v => v >= 2 ? "#2ec27e" : "#ef5b5b"), borderRadius: 4 }] },
    options: { responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true, suggestedMax: 4, grid: { color: "#1c2642" } }, x: { grid: { display: false } } } },
  };
  if (charts.cCov) { charts.cCov.data = cfg.data; charts.cCov.update("none"); } else charts.cCov = new Chart($("cCov"), cfg);
  const ok = vals.filter(v => v >= 2).length;
  return { ok, total: labels.length };
}

/* Simple anomaly detection: flag the latest reading if it is > 3 standard deviations
   from that device's mean in the loaded range. Swap this for your AI model later. */
function zscore(values, x) {
  const n = values.length; if (n < 20) return null;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / n) || 1;
  return { z: (x - mean) / sd, mean };
}

function renderInsights(cov) {
  const out = [];
  for (const [dev, meta] of Object.entries(DEVICES)) {
    const field = meta.type === "co2" ? "co2" : meta.type === "water" ? "probe1_temp_C" : "vib_count";
    const vals = byDevice(dev).map(r => num(r.data?.[field])).filter(v => v !== null);
    if (!vals.length) continue;
    const res = zscore(vals.slice(0, -1), vals.at(-1));
    if (res && Math.abs(res.z) > 3)
      out.push(`<div class="insight bad"><b>${meta.label}</b>: latest ${field} = ${vals.at(-1)} is unusual (z = ${res.z.toFixed(1)}, average ${res.mean.toFixed(1)}).</div>`);
  }
  for (const dev of Object.keys(DEVICES).filter(d => DEVICES[d].type === "co2")) {
    const last = byDevice(dev).at(-1);
    if (last && num(last.data?.co2) > 1000)
      out.push(`<div class="insight warn"><b>${DEVICES[dev].label}</b>: CO₂ above 1000 ppm — ventilation recommended.</div>`);
  }
  if (health) {
    const pct = 100 * health.db_size_mb / health.limit_mb;
    const th = +health.today_hours;
    out.push(`<div class="insight ${th >= 2 ? "good" : "warn"}">Today: <b>${th.toFixed(1)} h</b> collected${th >= 2 ? " — target met" : " — need 2 h, please collect"}.</div>`);
    out.push(`<div class="insight ${pct > 80 ? "bad" : ""}">Storage: <b>${health.db_size_mb} MB</b> of ${health.limit_mb} MB (${pct.toFixed(1)}%) · ${(+health.total_rows).toLocaleString()} readings total.</div>`);
  }
  out.push(`<div class="insight ${cov.ok >= 21 ? "good" : ""}">Coverage: <b>${cov.ok}</b> of ${cov.total} days in this range have ≥ 2 hours of data (target: 21 days).</div>`);
  if (out.length === 1) out.unshift(`<div class="insight good">All sensors within their normal range.</div>`);
  $("insights").innerHTML = out.join("");
}

function renderAll() {
  rows.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const co2Devs = Object.keys(DEVICES).filter(d => DEVICES[d].type === "co2");
  lineChart("cCo2", co2Devs.map(d => series(d, "co2")));
  lineChart("cTemp", [
    ...co2Devs.map(d => series(d, "temperature")),
    { ...series("WATER_QUALITY_EAB3", "probe1_temp_C"), label: "Water probe 1" },
  ]);
  lineChart("cHum", co2Devs.map(d => series(d, "humidity")));
  lineChart("cWater", [
    { ...series("WATER_QUALITY_EAB3", "probe1_val1_raw"), label: "Electric Conductivity", borderColor: "#4cc9f0", backgroundColor: "#4cc9f0" },
    { ...series("WATER_QUALITY_EAB3", "probe2_val_raw"),  label: "pH",      borderColor: "#f72585", backgroundColor: "#f72585" },
    { ...series("WATER_QUALITY_EAB3", "probe3_val_raw"),  label: "Turbidity",      borderColor: "#ffb703", backgroundColor: "#ffb703" },
  ]);
  lineChart("cVib", [series("VIBRATION_SENSOR_9A79", "vib_count", null, false)], { type: "bar", zero: true });
  renderCards();
  renderInsights(renderCoverage());
}

/* ---------------- Start ---------------- */
$("range").onchange = loadRows;
$("refresh").onclick = loadRows;
loadRows();
setInterval(loadRows, 5 * 60 * 1000);   // auto-refresh every 5 min
