"""
IoT collector: MQTT (broker.emqx.io) -> Supabase + local backup file.

Run on any laptop, any time. Several people can run it at once;
duplicates are ignored by the database (dedup_id is unique).

Setup (once):
    pip install paho-mqtt requests
Run:
    python collector.py
Stop:
    Ctrl + C
"""

import json
import os
import queue
import socket
import threading
import time
import uuid
from datetime import datetime, timezone

import paho.mqtt.client as mqtt
import requests

# ------------------------------------------------------------------ CONFIG
SUPABASE_URL = os.getenv("SUPABASE_URL", "https://engzgfhedemnalnbxkgc.supabase.co/rest/v1/")
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "sb_publishable_zgIO8QRE2Q1WeWl7dTNO9Q_Bs0Q5t_o")
COLLECTOR    = os.getenv("COLLECTOR", socket.gethostname())   # shows who saved each row

BROKER = "broker.emqx.io"
PORT   = 1883

# topic -> sensor type
TOPICS = {
    "WATER_QUALITY_EAB3":       "water",
    "Milesight_EM500_C02_2710": "co2",
    "Milesight_EM500_C02_2032": "co2",
    "Milesight_EM500_C02_1987": "co2",
    "VIBRATION_SENSOR_9A79":    "vibration",
}

BACKUP_DIR = "backup"   # one .jsonl file per day, raw messages
# -------------------------------------------------------------------------

pending: "queue.Queue[dict]" = queue.Queue()
stats = {"received": 0, "saved": 0, "failed": 0}


def headers() -> dict:
    h = {
        "apikey": SUPABASE_KEY,
        "Content-Type": "application/json",
        # ignore rows whose dedup_id already exists, don't send rows back
        "Prefer": "resolution=ignore-duplicates,return=minimal",
    }
    if SUPABASE_KEY.startswith("eyJ"):          # legacy anon key is a JWT
        h["Authorization"] = f"Bearer {SUPABASE_KEY}"
    return h


def to_row(topic: str, msg: dict) -> dict:
    """Turn one ChirpStack uplink message into one database row."""
    rx = (msg.get("rxInfo") or [{}])[0]
    return {
        "dedup_id":    msg.get("deduplicationId") or str(uuid.uuid4()),
        "device":      msg.get("deviceInfo", {}).get("deviceName", topic),
        "sensor_type": TOPICS.get(topic, "unknown"),
        "ts":          msg.get("time") or datetime.now(timezone.utc).isoformat(),
        "data":        msg.get("object", {}),
        "rssi":        rx.get("rssi"),
        "snr":         rx.get("snr"),
        "f_cnt":       msg.get("fCnt"),
        "collector":   COLLECTOR,
    }


def backup(topic: str, raw: str) -> None:
    os.makedirs(BACKUP_DIR, exist_ok=True)
    day = datetime.now().strftime("%Y-%m-%d")
    with open(os.path.join(BACKUP_DIR, f"{day}.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"topic": topic, "payload": raw}) + "\n")


def uploader() -> None:
    """Background thread: sends queued rows to Supabase, retries if offline."""
    url = f"{SUPABASE_URL}/rest/v1/readings?on_conflict=dedup_id"
    while True:
        batch = [pending.get()]
        time.sleep(1)                              # collect a few more, send together
        while not pending.empty() and len(batch) < 50:
            batch.append(pending.get())
        try:
            r = requests.post(url, headers=headers(), json=batch, timeout=15)
            if r.status_code in (200, 201, 204):
                stats["saved"] += len(batch)
            elif r.status_code in (400, 409, 422):     # bad data: retrying won't help
                print(f"  ! rejected by database ({r.status_code}): {r.text[:200]}")
            else:
                raise RuntimeError(f"{r.status_code}: {r.text[:200]}")
        except Exception as e:
            stats["failed"] += 1
            print(f"  ! upload failed ({e}); will retry in 10 s")
            for row in batch:
                pending.put(row)
            time.sleep(10)


def on_connect(client, userdata, flags, reason_code, properties=None):
    if reason_code == 0:
        print(f"Connected to {BROKER}. Subscribing to {len(TOPICS)} topics...")
        for t in TOPICS:
            client.subscribe(t, qos=0)
    else:
        print(f"Connect failed: {reason_code}")


def on_message(client, userdata, m):
    raw = m.payload.decode("utf-8", errors="replace")
    backup(m.topic, raw)
    try:
        row = to_row(m.topic, json.loads(raw))
    except json.JSONDecodeError:
        print(f"  ! not JSON on {m.topic}, saved to backup only")
        return
    pending.put(row)
    stats["received"] += 1
    local = datetime.fromisoformat(row["ts"].replace("Z", "+00:00")).astimezone()
    print(f"{local:%H:%M:%S}  {row['device']:<26} {json.dumps(row['data'])[:80]}")


def main():
    if "YOUR-PROJECT" in SUPABASE_URL:
        print("Set SUPABASE_URL and SUPABASE_KEY at the top of this file first.")
        return
    threading.Thread(target=uploader, daemon=True).start()

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,
                         client_id=f"iot-collector-{uuid.uuid4().hex[:8]}")
    client.on_connect = on_connect
    client.on_message = on_message
    client.reconnect_delay_set(min_delay=1, max_delay=30)
    client.connect(BROKER, PORT, keepalive=60)
    client.loop_start()

    started = time.time()
    try:
        while True:
            time.sleep(60)
            mins = (time.time() - started) / 60
            print(f"--- {mins:.0f} min running | received {stats['received']} | "
                  f"saved {stats['saved']} | waiting {pending.qsize()}")
    except KeyboardInterrupt:
        print("\nStopping... flushing remaining rows")
        t_end = time.time() + 15
        while not pending.empty() and time.time() < t_end:
            time.sleep(1)
        client.loop_stop()
        client.disconnect()
        print(f"Done. Saved {stats['saved']} rows this session.")


if __name__ == "__main__":
    main()
