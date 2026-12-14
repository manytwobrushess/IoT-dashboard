"""Called by the GitHub Action (.github/workflows/data-check.yml).

MODE=daily  (8:17 pm)   -> issue if today < 2 h, weekly report on Sunday
MODE=stale  (every 3 h) -> issue if no new reading for STALE_MINUTES,
                           auto-close that issue once data flows again

Writes issue_title.txt + issue.md only when there is something to report,
and close_offline.txt when an open 'offline' issue should be closed.
"""
import json, os, urllib.request
from datetime import datetime, timedelta, timezone

MODE          = os.getenv("MODE", "daily").strip() or "daily"
STALE_MINUTES = int(os.getenv("STALE_MINUTES", "60"))
OPEN_OFFLINE  = int(os.getenv("OPEN_OFFLINE", "0") or 0)   # open 'offline' issues (from the workflow)

url = os.environ["SUPABASE_URL"].strip().rstrip("/")
if url.endswith("/rest/v1"):
    url = url[: -len("/rest/v1")]
key = os.environ["SUPABASE_KEY"].strip()
dashboard = os.getenv("DASHBOARD_URL", "https://iot-dashboard-sage-ten.vercel.app/").strip()
mention = os.getenv("MENTION", "").strip()   # e.g. "@ali @mei" -> GitHub emails them

headers = {"apikey": key, "Content-Type": "application/json"}
if key.startswith("eyJ"):
    headers["Authorization"] = f"Bearer {key}"
req = urllib.request.Request(f"{url}/rest/v1/rpc/db_health", data=b"{}", headers=headers, method="POST")
h = json.load(urllib.request.urlopen(req, timeout=30))
print(json.dumps(h, indent=2))

MYT = timezone(timedelta(hours=8))
myt = datetime.now(MYT)
f = lambda v: float(v or 0)
tick = lambda v: "✅" if f(v) > 0 else "❌"

today = next((d for d in h["days"] if d["day"] == h["today_myt"]), {})
today_h, today_n = f(h["today_hours"]), today.get("readings", 0)
pct = 100 * f(h["db_size_mb"]) / h["limit_mb"]

last_at = h.get("last_reading_at")
last_txt = "no data yet"
if last_at:
    last_txt = datetime.fromisoformat(last_at.replace("Z", "+00:00")).astimezone(MYT).strftime("%d %b %H:%M")
mins = h.get("minutes_since_last")
mins = int(mins) if mins is not None else None

slots_today = (f"🌅 morning {f(today.get('morning')):.1f} h {tick(today.get('morning'))} · "
               f"☀️ afternoon {f(today.get('afternoon')):.1f} h {tick(today.get('afternoon'))} · "
               f"🌙 night {f(today.get('night')):.1f} h {tick(today.get('night'))}")
rows = "\n".join(
    f"| {d['day']} | {d['readings']} | {f(d['hours']):.1f} | {f(d.get('morning')):.1f} | "
    f"{f(d.get('afternoon')):.1f} | {f(d.get('night')):.1f} | {'✅' if f(d['hours']) >= 2 else '❌'} |"
    for d in h["days"][-14:]
)
table = ("| Day | Readings | Hours | 🌅 Morning | ☀️ Afternoon | 🌙 Night | ≥ 2 h |\n"
         "| --- | --- | --- | --- | --- | --- | --- |\n" + rows)
summary = (f"- **Today ({h['today_myt']})**: {today_h:.1f} h collected, {today_n} readings\n"
           f"- **Today by time slot**: {slots_today}\n"
           f"- **Last reading**: {last_txt} (by `{h.get('last_collector') or '?'}`)\n"
           f"- **Days with ≥ 2 h**: {h['days_ok']} (target 21)\n"
           f"- **Storage**: {h['db_size_mb']} MB of {h['limit_mb']} MB ({pct:.1f}%)\n"
           f"- **Total readings (all days)**: {h['total_rows']}\n"
           f"- **Dashboard**: {dashboard}\n")
how_to = (f"Whoever is free: run `collector.py`, or open the [dashboard]({dashboard}) and tap **Start collecting**.\n"
          f"On the dashboard: type **your name** in the box and make sure **save to database** is ticked ✅ before you tap Start.\n")

title = body = None

if MODE == "stale":
    if mins is None or mins > STALE_MINUTES:
        if OPEN_OFFLINE == 0:                       # only one alert until it's fixed
            title = f"🔌 Collector offline — no new data since {last_txt}"
            body = (f"No new reading has arrived for **{mins if mins is not None else '?'} minutes** "
                    f"(last by `{h.get('last_collector') or '?'}`).\n"
                    f"Check the ESP32 (power, Wi-Fi) or start a backup collector.\n{how_to}\n{summary}")
        else:
            print("Still offline, alert already open — no new issue.")
    elif OPEN_OFFLINE > 0:
        open("close_offline.txt", "w").write(f"✅ Data is flowing again — last reading {last_txt}. Closing automatically.")
        print("Back online, will close the offline issue.")
    else:
        print(f"Fresh data ({mins} min ago), nothing to report.")
else:  # daily
    if today_h < 2:
        title = f"⚠️ Only {today_h:.1f} h collected today ({h['today_myt']}) — please collect before midnight"
        body = (f"Today has **{today_h:.1f} hours** of data; the target is 2 hours per day.\n{how_to}\n"
                f"{summary}\n### Last 14 days\n{table}\n")
    elif myt.weekday() == 6:   # Sunday
        title = f"📊 Weekly data report — {h['days_ok']} days with ≥ 2 h"
        body = (f"Weekly summary.\n\n{summary}\n### Last 14 days\n{table}\n\n"
                f"Reminder: export the `readings` table to CSV and upload it to the group Drive.\n")
    if pct > 80:
        if title:
            title += f" 🚨 storage at {pct:.0f}%"
        else:
            title, body = f"🚨 Supabase storage at {pct:.0f}% of the free limit", f"Storage is getting full.\n\n{summary}"

if title:
    if mention:
        body = f"{mention}\n\n{body}"
    open("issue_title.txt", "w", encoding="utf-8").write(title)
    open("issue.md", "w", encoding="utf-8").write(body)
    print("Issue will be created:", title)
elif MODE == "daily":
    print("All good today, no issue created.")