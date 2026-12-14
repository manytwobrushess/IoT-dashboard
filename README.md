<<<<<<< HEAD
# IoT Dashboard — Level 11 WiPNET sensors
hello@@!
=======
# IoT Dashboard - Vibration, CO2, Water Quality sensors
<<<<<<< Updated upstream
=======
im newbie 666
>>>>>>> Stashed changes
hello
>>>>>>> 2575338c9951c8567b60ab5db5d2847d2bf9e922
Live dashboard: https://iot-dashboard-sage-ten.vercel.app/
Backup collector page: https://iot-dashboard-sage-ten.vercel.app/collect.html

5 sensors → `broker.emqx.io` (MQTT) → collector → Supabase (cloud database) → dashboard.
MQTT keeps **no history**: if nobody is collecting, readings are lost. Target: **≥ 2 hours of data every day for 3 weeks.**

---

## 1. What do I need to install?

Pick your role. You only need the rows for your role.

| Role | Install | Accounts |
| --- | --- | --- |
| **Collect with phone** | Nothing | None |
| **Collect with laptop** | [Python 3](https://www.python.org/downloads/) (Windows: tick **"Add python.exe to PATH"**) | None |
| **24/7 spare Android phone** | [Termux](https://f-droid.org/packages/com.termux/) from **F-Droid** (not Play Store) | None |
| **Edit the dashboard** (Task A) | [VS Code](https://code.visualstudio.com/) + [GitHub Desktop](https://desktop.github.com/) · VS Code extension **Live Server** (optional, live preview) | GitHub account, accept the repo invite |
| **AI feature** (Task B) | VS Code + GitHub Desktop + Python 3 · VS Code extensions **Python** and **Jupyter** | GitHub account, accept the repo invite |

> GitHub Desktop handles commit/push for you. If you'd rather use VS Code's Source Control tab or `git` in the terminal, also install [Git for Windows](https://git-scm.com/download/win) — GitHub Desktop does **not** install it for VS Code.

---

## 2. How to collect data

### Option A — Phone (easiest)
1. Open the dashboard link (or `collect.html` if the dashboard is being redesigned).
2. Type **your name** → make sure **Save to database** is ticked ✅ → tap **Start collecting**.
3. Keep the screen on, charger plugged in, don't switch apps. Stop after 2+ hours.

### Option B — Laptop (Python)
First time only:
```bash
# get the code: GitHub Desktop → Clone repository, or download ZIP from GitHub
cd IoT-dashboard/collector
pip install -r requirements.txt      # installs paho-mqtt + requests
```
Every time:
```bash
cd IoT-dashboard/collector
python collector.py                  # Ctrl + C to stop
```
You should see readings printing, and every minute a line with `saved` going up.
Raw messages are also kept in `collector/backup/` (not uploaded to GitHub).

### Option C — Spare Android phone, 24/7
In Termux:
```bash
pkg install python git
git clone https://github.com/manytwobrushess/IoT-dashboard.git
cd IoT-dashboard/collector
pip install -r requirements.txt
termux-wake-lock                     # stops the phone sleeping
python collector.py
```
Keep it plugged in, on Wi-Fi, somewhere cool.

Two people collecting at the same time is fine — duplicates are ignored automatically.

---

## 3. Reminder email

Every evening at **8:17 pm**, if today has less than 2 hours of data, GitHub opens an issue and emails everyone @mentioned in it.
To get it: accept the repo invite, click **Watch** on the repo, and make sure GitHub → Settings → Notifications → *Participating, @mentions* → **Email** is ticked.
After collecting, close the issue with **Mark as → Completed**.

---

## 4. Folder structure — what is safe to edit

```
IoT-dashboard/
├── index.html            ✅ safe — dashboard layout
├── css/style.css         ✅ safe — colours, fonts, spacing
├── js/dashboard.js       ✅ safe — charts, cards, insights
├── js/core.js            ⛔ DO NOT EDIT — saves data to the database
├── collect.html          ⛔ do not redesign — backup collector page
├── collector/            ⛔ laptop collector (collector.py, requirements.txt)
├── database/             ⛔ SQL already run in Supabase (kept for reference)
└── .github/              ⛔ daily reminder check
```

Rules for the dashboard redesign:
- `js/dashboard.js` finds elements by `id`. The list of ids is at the top of that file — keep them, or update both places.
- Test on your laptop first (open `index.html`, or Live Server). Check data loads and **Start collecting** still saves, then push.
- Never put any secret key in these files — the site is public. Only the Supabase *publishable* key belongs in `js/core.js`.

---

## 5. For the AI feature (Task B)

Read data with Python using the same public key (ask the repo owner for the URL/key, or copy from `js/core.js`):
```bash
pip install requests pandas scikit-learn matplotlib
```
```python
import requests, pandas as pd
URL = "https://<project>.supabase.co"; KEY = "sb_publishable_..."
r = requests.get(f"{URL}/rest/v1/v_co2?select=*&order=ts.asc&limit=10000", headers={"apikey": KEY})
df = pd.DataFrame(r.json()); df["ts"] = pd.to_datetime(df["ts"])
print(df.groupby("device").co2_ppm.describe())
```
Views available: `v_co2`, `v_water`, `v_vibration`, `v_daily_coverage`. Raw table: `readings`.

---

## 6. Owner notes (things only the repo owner manages)

| Service | What | Note |
| --- | --- | --- |
| Supabase | Database `iot-dashboard` | Free plan: 500 MB (we use ~11 MB). Pauses after 1 week of no activity. |
| Vercel | Hosts the dashboard | Auto-deploys on every push to `main` |
| GitHub Secrets | `SUPABASE_URL`, `SUPABASE_KEY` | Used by the daily check |
| cron-job.org | Triggers the daily check at 8:17 pm MYT | Uses a GitHub token — **expires 11 Feb 2027** |
| GitHub variable (optional) | `NOTIFY_USERS` = `@user1 @user2` | Who gets @mentioned in reminders |


//heelelooooo