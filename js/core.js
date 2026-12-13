/* =================== CONFIG — fill these two in =================== */
const SUPABASE_URL = "https://engzgfhedemnalnbxkgc.supabase.co";
const SUPABASE_KEY = "sb_publishable_zgIO8QRE2Q1WeWl7dTNO9Q_Bs0Q5t_o";
/* ================================================================== */

// accept URLs pasted with a trailing "/" or "/rest/v1/" by mistake
const SB_URL = SUPABASE_URL.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
const SB_KEY = SUPABASE_KEY.trim();

const BROKER_WS = "wss://broker.emqx.io:8084/mqtt";
const DEVICES = {
  "WATER_QUALITY_EAB3":       {type:"water",     label:"Water EAB3",     color:"#4cc9f0"},
  "Milesight_EM500_C02_2710": {type:"co2",       label:"CO₂ 2710",       color:"#f72585"},
  "Milesight_EM500_C02_2032": {type:"co2",       label:"CO₂ 2032",       color:"#b388ff"},
  "Milesight_EM500_C02_1987": {type:"co2",       label:"CO₂ 1987",       color:"#ffb703"},
  "VIBRATION_SENSOR_9A79":    {type:"vibration", label:"Vibration 9A79", color:"#2ec27e"},
};

const $ = id => document.getElementById(id);
const store = { get(k){ try{return localStorage.getItem(k)}catch(e){return null} },
                set(k,v){ try{localStorage.setItem(k,v)}catch(e){} } };

/* ---------------- Supabase REST helpers ---------------- */
function sbHeaders(extra = {}) {
  const h = { apikey: SB_KEY, "Content-Type": "application/json", ...extra };
  if (SB_KEY.startsWith("eyJ")) h.Authorization = "Bearer " + SB_KEY; // legacy anon JWT
  return h;
}

async function saveRow(row) {
  const r = await fetch(`${SB_URL}/rest/v1/readings?on_conflict=dedup_id`, {
    method: "POST",
    headers: sbHeaders({ Prefer: "resolution=ignore-duplicates,return=minimal" }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 120));
}

function setDb(ok, text) {
  const dot = $("dbDot"), status = $("dbStatus");
  if (dot) dot.classList.toggle("on", ok);
  if (status) status.textContent = text;
}
function log(t) {
  const el = $("log");
  if (!el) return;
  el.textContent = `${new Date().toLocaleTimeString()}  ${t}\n` + el.textContent.slice(0, 4000);
}

/* ---------------- Collector (MQTT over WebSocket) ---------------- */
let client = null, wakeLock = null, started = 0, timer = null;
const sess = { recv: 0, saved: 0 };

function toRow(topic, msg) {
  const rx = (msg.rxInfo || [{}])[0] || {};
  return {
    dedup_id: msg.deduplicationId || crypto.randomUUID(),
    device: msg.deviceInfo?.deviceName || topic,
    sensor_type: DEVICES[topic]?.type || "unknown",
    ts: msg.time || new Date().toISOString(),
    data: msg.object || {},
    rssi: rx.rssi ?? null, snr: rx.snr ?? null, f_cnt: msg.fCnt ?? null,
    collector: ($("collectorName")?.value || "browser").trim(),
  };
}

async function keepAwake() {
  try {
    if ("wakeLock" in navigator) {
      wakeLock = await navigator.wakeLock.request("screen");
      $("sWake").textContent = "kept awake";
      wakeLock.addEventListener("release", () => $("sWake").textContent = "off");
    } else $("sWake").textContent = "not supported — disable auto-lock";
  } catch (e) { $("sWake").textContent = "blocked — disable auto-lock"; }
}
document.addEventListener("visibilitychange", () => {
  if (client && document.visibilityState === "visible") keepAwake();
});

function startCollecting() {
  store.set("collectorName", $("collectorName").value);
  client = mqtt.connect(BROKER_WS, {
    clientId: "iot-web-" + Math.random().toString(16).slice(2, 10),
    reconnectPeriod: 3000, connectTimeout: 10000, clean: true,
  });
  client.on("connect", () => {
    $("mqttDot").classList.add("on"); $("mqttStatus").textContent = "Live: connected";
    client.subscribe(Object.keys(DEVICES), { qos: 0 });
    log("Connected, subscribed to " + Object.keys(DEVICES).length + " topics");
  });
  client.on("reconnect", () => { $("mqttStatus").textContent = "Live: reconnecting…"; });
  client.on("close", () => { $("mqttDot").classList.remove("on"); });
  client.on("error", e => log("MQTT error: " + e.message));
  client.on("message", async (topic, payload) => {
    let msg; try { msg = JSON.parse(payload.toString()); } catch { return; }
    const row = toRow(topic, msg);
    sess.recv++; $("sRecv").textContent = sess.recv;
    log(`${DEVICES[topic]?.label || topic}: ${JSON.stringify(row.data).slice(0, 90)}`);
    if ($("saveToDb").checked && !SB_URL.includes("YOUR-PROJECT")) {
      try { await saveRow(row); sess.saved++; $("sSaved").textContent = sess.saved; }
      catch (e) { log("Save failed: " + e.message); }
    }
  });
  started = Date.now();
  timer = setInterval(() => $("sTime").textContent = Math.floor((Date.now() - started) / 60000) + " min", 10000);
  keepAwake();
  $("collectBtn").textContent = "Stop collecting"; $("collectBtn").className = "stop";
}

function stopCollecting() {
  client?.end(true); client = null;
  wakeLock?.release(); wakeLock = null;
  clearInterval(timer);
  $("mqttDot").classList.remove("on"); $("mqttStatus").textContent = "Live: off";
  $("collectBtn").textContent = "Start collecting"; $("collectBtn").className = "primary";
  log(`Stopped. Session saved ${sess.saved} readings.`);
}

// only wire up the collector UI if this page actually has it (collect.html)
if ($("collectBtn")) {
  $("collectorName").value = store.get("collectorName") || "";
  $("collectBtn").onclick = () => client ? stopCollecting() : startCollecting();
}
