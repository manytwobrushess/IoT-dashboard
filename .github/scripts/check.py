"""Called by the GitHub Action. Writes issue_title.txt + issue.md only when
there is something to report; otherwise writes nothing (no issue, no email)."""
import json, os, urllib.request
from datetime import datetime, timedelta, timezone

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

myt = datetime.now(timezone(timedelta(hours=8)))
today_h = float(h["today_hours"])
today_n = next((d["readings"] for d in h["days"] if d["day"] == h["today_myt"]), 0)
pct = 100 * float(h["db_size_mb"]) / h["limit_mb"]
print(json.dumps(h, indent=2))

rows = "\n".join(
    f"| {d['day']} | {d['readings']} | {float(d['hours']):.1f} | {'✅' if float(d['hours']) >= 2 else '❌'} |"
    for d in h["days"][-14:]
)
table = f"| Day | Readings | Hours collected | ≥ 2 h |\n| --- | --- | --- | --- |\n{rows}"
summary = (f"- **Today ({h['today_myt']})**: {today_h:.1f} h collected, {today_n} readings\n"
           f"- **Days with ≥ 2 h**: {h['days_ok']} (target 21)\n"
           f"- **Storage**: {h['db_size_mb']} MB of {h['limit_mb']} MB ({pct:.1f}%)\n"
           f"- **Total readings (all days)**: {h['total_rows']}\n"
           f"- **Dashboard**: {dashboard}\n")

title = None
if today_h < 2:
    title = f"⚠️ Only {today_h:.1f} h collected today ({h['today_myt']}) — please collect before midnight"
    body = (f"Today has **{today_h:.1f} hours** of data; the target is 2 hours per day.\n"
            f"Whoever is free: run `collector.py`, or open the [dashboard]({dashboard}) and tap **Start collecting**.\n\n"
            f"On the dashboard: type **your name** in the box and make sure **save to database** is ticked ✅ before you tap Start.\n\n"
            f"{summary}\n### Last 14 days\n{table}\n")
elif myt.weekday() == 6:   # Sunday
    title = f"📊 Weekly data report — {h['days_ok']} days with ≥ 2 h"
    body = (f"Weekly summary.\n\n{summary}\n### Last 14 days\n{table}\n\n"
            f"Reminder: export the `readings` table to CSV and upload it to the group Drive.\n")
if pct > 80:
    if title:
        title += f" 🚨 storage at {pct:.0f}%"
    else:
        title = f"🚨 Supabase storage at {pct:.0f}% of the free limit"
        body = f"Storage is getting full.\n\n{summary}"

if title:
    if mention:
        body = f"{mention}\n\n{body}"
    open("issue_title.txt", "w", encoding="utf-8").write(title)
    open("issue.md", "w", encoding="utf-8").write(body)
    print("Issue will be created:", title)
else:
    print("All good today, no issue created.")
