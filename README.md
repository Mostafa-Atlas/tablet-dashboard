# Drift tablet dashboard

Drift combines a live dashboard, an admin workspace and an optional ChatGPT panel. The dashboard works without an OpenAI account.

| Address | What you can do |
| --- | --- |
| `/` | Check timers, tasks, calendar events, routines, notes and PC readings. |
| `/#chatgpt` | Start a voice session or view replies and images. |
| `/admin` | Set up your account, edit the workspace and manage backups. |
| `/classic` and `/classic/admin` | Use the original views for weather, Now Playing and alarm controls. |

The Node.js server sends live updates to every open view. All views use the same saved data. The optional Python agent reports readings from one Windows or Linux PC.

## Start the server

Use Node 24 and npm, or Docker with Compose. From the repository directory:

```bash
npm ci
cp .env.example .env
npm start
```

In PowerShell, use `Copy-Item .env.example .env` instead of `cp`. Open [the display](http://localhost:1200) or [admin](http://localhost:1200/admin); use the server's LAN/Tailscale address from another device. On first boot, create an admin account (username 3–32 letters, digits or `._-`; password at least 6 characters). There is no default password. Hardware readings stay unavailable until an agent sends them.

The server listens on all interfaces. Public reads are unauthenticated. PC and Now Playing submissions are unauthenticated but restricted to one exact source IP through `PC_ALLOW_IP`. Admin changes require a token or HTTP Basic credentials. Keep it on that trusted network; this project does not provide public-internet deployment or agent authentication.

## Configuration

Copy `.env.example` to `.env` and adjust:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `1200` | Server port; with Compose, the published host port |
| `APP_TIMEZONE` | `Africa/Cairo` | IANA timezone for clock, local timer inputs and calendar display; invalid zones stop startup |
| `WEATHER_LAT` / `WEATHER_LON` | `29.9668` / `30.9333` | Weather location (6th of October City, Giza) |
| `DATA_DIR` | `./data` | Persistent directory; Compose mounts it at `/data` |
| `PC_ALLOW_IP` | `192.168.50.2` | Exact actual socket-peer IP allowed to POST `/api/pc` and `/api/now-playing`; no subnet list or forwarded-header trust |
| `ADMIN_USER` / `ADMIN_PASS` | unset | Optional legacy login, only while no stored account exists |

Create the account through `/admin` even if using the legacy login. Stored passwords are scrypt hashes. Once an account exists, environment credentials stop working; changing `ADMIN_PASS` cannot reset that account. Compose intentionally does not pass legacy credentials. Browser sessions expire after seven days and are lost when the server restarts.

Set `PC_ALLOW_IP` to the reporting machine's actual source IP **before starting the agent**. The default `192.168.50.2` matches the original Windows LAN setup. For a local agent talking directly to a non-container server use `127.0.0.1` (or `::1` if that is the actual IPv6 peer); using `SERVER=http://127.0.0.1:1200` makes the IPv4 choice explicit. For another Linux/Windows host use its LAN IP; for a Tailscale path use its Tailscale IP. IPv4-mapped IPv6 is normalized, so `::ffff:192.168.50.2` matches `192.168.50.2`. Docker NAT or a reverse proxy can change the peer seen by Node: use the actual container-facing source IP for the chosen route, and keep the port on the trusted network. `X-Forwarded-For` does not authorize a sender. There is one exact allowed address, and this check is not an authentication token. A 403 submission means the peer did not match; restart the server after changing its setting.

## Docker

```bash
docker compose up -d --build
docker compose logs -f dashboard
```

The image installs locked production packages with `npm ci --omit=dev`; its healthcheck calls `/api/health`. The JSON data and backup persist in `./data` by default. The agent runs on the machine being measured, outside the server container. To update, back up the persistent directory, pull the code, then run `docker compose up -d --build` again.

Compose reads the configuration values above from `.env`. The container always listens on port 1200; `PORT` controls its host mapping. Give the container write access to the mounted data directory. Run exactly one server process/container against each `DATA_DIR`: there is no cross-process lock or shared-writer support.

## Choose one reporting machine

Run **either the Linux agent or the Windows agent** for a dashboard. It has one PC card, and concurrent agents overwrite that same card; there is no multi-device identity or history. Multiple device cards would require future backend/UI work.

Both entrypoints share sampling and transport. They send `cpu`, `ram`, `gpu`, `cpuTemp`, `gpuTemp`, `uptimeSec`, `disks` and boolean `capabilities` to `/api/pc`. Unavailable/unsupported readings are JSON `null` and show as unavailable; real zero readings remain zero. The first CPU reading is unavailable while psutil establishes its sampling interval. Capabilities describe availability in the current sample, not guaranteed hardware support.

- Polling defaults to every 2 seconds, plus sampling/send time. Set `INTERVAL` to a positive finite number of seconds within Python's supported wait range. Long intervals can intentionally cause the display's 10-second PC freshness threshold to mark it stale.
- Mounted disk usage is cached for three hours, including an empty result; inaccessible mounts are skipped. The API retains at most eight disks; the kiosk displays at most six. This is current cached capacity, not a usage history.
- GPU load and temperature use the first GPU from `nvidia-smi` if installed and readable, with a two-second subprocess timeout. AMD/Intel GPU readings remain unavailable in this implementation. CPU temperatures use supported psutil CPU sensor groups when readable; Windows commonly has none. No elevated agent privileges are required.
- Each HTTP attempt has a five-second socket timeout and does not read the response body. Failed sends are logged and retried on the next cycle. Ctrl+C or SIGTERM requests shutdown; an in-flight sensor/network operation can finish before exit.
- Both entrypoints load `agent/.env` at startup, never during import and never the server's root `.env`. Copy `agent/.env.example` to `agent/.env` if desired. Existing process variables and systemd's `EnvironmentFile` take precedence; `SERVER`, `INTERVAL`, and `MEDIA_ENABLED` are recognized. This minimal loader supports plain or quoted values and full-line comments, without variable interpolation or shell evaluation. Configuration is validated before hardware/network work.
- When psutil is missing on Windows, bounded two-second PowerShell CIM queries provide CPU/RAM/fixed-drive readings; unsupported values and uptime/CPU temperature remain unavailable. Linux requires psutil and exits with an install message if it is missing.

### Linux

Use Python 3.11+ with `venv` support. From the repository directory:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r agent/requirements.txt
SERVER=http://192.168.1.50:1200 INTERVAL=2 .venv/bin/python agent/linux_agent.py
```

Set `SERVER` to the dashboard's LAN/Tailscale address; localhost works only when the dashboard runs on the same host. Set the **server's** `PC_ALLOW_IP` to this Linux machine's actual peer IP; the default is the original Windows machine's address. Linux installs skip the Windows-only SDK requirement and do not publish media.

For an optional boot service, [agent/tablet-dashboard-agent.service](agent/tablet-dashboard-agent.service) runs as a dedicated unprivileged `tablet-agent` user. It assumes a readable installation at `/opt/tablet-dashboard` and a venv there. Copy the repository there first, create its venv with the commands above, then adapt these setup commands to your distribution:

```bash
sudo useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin tablet-agent
sudo install -m 600 agent/linux-agent.env.example /etc/tablet-dashboard-agent.env
sudoedit /etc/tablet-dashboard-agent.env
sudo install -m 644 agent/tablet-dashboard-agent.service /etc/systemd/system/tablet-dashboard-agent.service
sudo systemctl daemon-reload
sudo systemctl enable --now tablet-dashboard-agent.service
journalctl -u tablet-dashboard-agent.service -f
```

Run those commands yourself when ready; nothing in this repository installs or activates the service automatically. Edit `SERVER` in the environment file before starting. Keep the code/venv readable and executable by `tablet-agent`; it needs no write access to the installation or dashboard data. The service declares its working directory and environment file explicitly, drops privileges, and requests a read-only filesystem. If your distribution restricts GPU/temperature access, leave those readings unavailable or grant only the relevant device-group access; do not run the agent as root. To stop it: `sudo systemctl disable --now tablet-dashboard-agent.service`.

### Windows

From the repository in PowerShell:

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r agent/requirements.txt
$env:SERVER="http://192.168.1.50:1200"
$env:INTERVAL="2"
.\.venv\Scripts\python.exe agent/agent.py
```

Use CPython **3.11** for the supported Windows Now Playing installation above. The pinned optional [`winsdk==1.0.0b10` package](https://pypi.org/project/winsdk/1.0.0b10/#files) publishes Windows CPython 3.8–3.12 wheels, including 3.11 x64 and ARM64; it has no CPython 3.13/3.14 wheels. The requirements marker skips winsdk on Linux and Python 3.13+, providing a telemetry-only path without attempting a Windows SDK source build. On newer Python, create the venv with your installed version and use the same requirements/entrypoint; installing psutil is still recommended. Set `MEDIA_ENABLED=0` in the environment or `agent/.env` to disable media on any version. Missing/unloadable SDK is logged and telemetry continues.

Now Playing reads the current Windows SMTC session (for example Spotify or a browser that exposes media controls). It sends title, artist, album, source app, playback state and optional embedded artwork to `/api/now-playing`. Run it as the signed-in desktop user; service/session isolation or apps that do not expose SMTC can leave media unavailable. It cannot control playback. Linux has no SMTC/MPRIS integration. SDK import, initialization, all native/async media calls, and media HTTP sends run in one separate Python process. Cooperative async work has a 2.5-second overall deadline and HTTP uses a five-second socket timeout. There are no media payload pipes or shared locks between this child and the PC loop, so even a native SDK call retaining its own Python GIL cannot block PC reporting. Shutdown terminates the child, waits at most 0.2 seconds, then escalates to kill with another 0.2-second wait; a failed/hung media child is not repeatedly respawned. Restart the agent to retry media initialization. The single child uses monotonic elapsed time, targeting every five seconds independently of `INTERVAL`, with no overlapping media cycles; slow cycles may run later. An unreadable session skips the update, while no current session sends `playing:false`. The display marks media stale after 30 seconds without an update. Supported artwork is JPEG/PNG/GIF/WebP below 160 KiB; streams close after reading. Artwork is resent on track changes or after 60 seconds, acknowledged only after successful upload, and retried after failed uploads. Metadata-only refreshes preserve same-track artwork on the server. Media is transient and excluded from disk state and exports.

The existing `python agent/agent.py` command also works when its Python environment has the requirements installed. For Task Scheduler, use the full venv Python path, the full script path, and the repository as **Start in**. A `.cmd` wrapper can set `SERVER` and `INTERVAL` before calling Python. Use `python.exe` with log redirection when diagnosing startup errors; `pythonw.exe` hides console logs.

## Tablet and admin behavior

Point a kiosk browser (for example Fully Kiosk Browser or Chrome) at `http://<server-ip>:1200` for the display alone. Use HTTPS for wake detection and the Android kiosk app. Configure fullscreen, keep-screen-on and reload-on-reconnect as needed. Admin works on a phone or desktop at `/admin`.

Drift shows live timers, tasks, Dayline, PC telemetry, the pinned note and routine checklists. Use the workspace status button to sign in or out. Changes made in admin appear on the tablet as they are saved. Calendar feeds, display settings, clock overrides and dashboard backups are available in the admin sidebar.

The dashboard also supports the following behavior across its views.

- To-dos support create/edit/delete, explicit reordering, high/normal/low priority, one-time dates, daily times, and weekly day/time schedules in `APP_TIMEZONE`. Completion resets per local day or Monday-based week; overdue weekly occurrences stay in the current week. Missing DST times skip that recurring occurrence, while autumn folds use the first instant and one completion. Admin can reschedule missed one-time tasks to later today (within an hour and before midnight), tomorrow at 09:00, or a chosen time. New tasks are rejected at 50 rather than discarding old items. The display combines due tasks and calendar entries in Today, marks missed tasks, and offers Up Next with local dismissal.
- A pinned note supports up to 1,000 characters. Daily/weekly routines provide named editable step checklists and progress, resetting on the local period boundary; limits are 10 routines and 20 steps each. Names allow 80 characters and step text 120. Admin creates, renames, reorders tasks, and checks/edits/deletes routine steps.
- The classic display puts the clock and weather at the top, with voice controls in the ChatGPT tab. Today, tasks, and notes sit beside timers, media, PC stats, and routines in landscape, and stack on smaller screens. Up Next is part of the Today column and leaves the rest of the display tappable. Admin provides overview/focus modes, normal/large text, per-section visibility, a custom empty message, and quiet-hour dimming. Empty columns collapse and all-hidden configurations show a fallback. Smoothed PC metrics respect reduced motion.
- Named long timers use days from now or a target date. Short timers use hours/minutes or the next occurrence of a clock time. Local wall times use `APP_TIMEZONE`. Explicitly dated local times that do not exist during a DST transition are rejected; clock-only requests choose the next valid occurrence, skipping a missing occurrence. Admin provides method selection, duration presets/previews, rename, recolor, pause/resume, restart, done and delete controls. New timers are rejected at 20. The API retains legacy timer routes and reset actions.
- Timer completion and task due times show occurrence-specific alarms with dismiss/snooze and sound. Browsers may block autoplay; use the alarm's Enable sound/retry control if shown and test on the tablet itself. Quiet hours and a hidden browser tab stop audio. Add your own `public/audio/alarm.mp3` to replace the built-in chime, rebuilding the Docker image afterward if applicable. Admin's Test sound plays on the device viewing admin. Alarm dismissal and snooze are local to the browser; physical speaker/autoplay behavior depends on that device.
- The clock override changes only the displayed dashboard clock. Timers, freshness and calendar event instants continue using real server time.
- Connect a calendar by pasting its secret iCal/ICS URL into admin. Its secret source URL is saved server-side and available only through authenticated settings, never in public snapshots. Display privacy replaces calendar titles with `Private event` and clears locations in public API/SSE responses as well as the kiosk; it does not make all public dashboard content private. The display shows today's all-day and timed events, with live/past states. Recurrence, exclusions and overrides are parsed by `node-ical`; the timeline covers 14 days and next-event search is bounded to one year. Automatic calendar refresh is every 10 minutes.
- A calendar URL can be saved even if its refresh fails. Admin reports that failure and keeps the draft; the server retries automatically. Changing the URL clears the old calendar's events; a failed refresh of the same URL retains its last successful events. Disconnect prevents a pending older fetch from restoring the calendar.
- Server connectivity and PC freshness have separate indicators. PC data becomes stale after 10 seconds without a sample. Cached weather/calendar values remain visible on fetch failure, alongside warnings. Calendar is stale after 20 minutes without success, weather after 30 minutes. Weather normally refreshes every 30 minutes.
- Admin checks mutation responses, keeps failed task/note/routine/display/calendar drafts and restores rejected checkbox/color changes. Import reports when another content save must finish, checks the selected JSON, and requires replacement confirmation. Updates from other admin clients arrive through SSE, with periodic polling as fallback. Focused controls are preserved while lists reconcile later. Cards keep their natural height in the landscape columns; the page scrolls when content exceeds the viewport in either orientation.

## ChatGPT voice

### Server-hosted voice

Drift can use the Codex App Server bundled with the ChatGPT desktop app on the host. The tablet stays in Drift. After the optional wake phrase is detected locally, Drift sends microphone audio to the host over a secure WebSocket. The host relays it to ChatGPT Voice and returns spoken audio, assistant transcripts, and supported PNG results. Transcripts use Drift’s Markdown reader. Desktop widgets and the ChatGPT desktop window require their own integrations.

Set `DRIFT_CHATGPT_BINARY` to the bundled `resources/codex` executable and `DRIFT_VOICE_BROWSER` to an installed Chromium browser on the same host. Optionally set `DRIFT_VOICE_SANDBOX` to the browser’s system sandbox helper and `DRIFT_CHATGPT_PROFILE` to a private credential directory. The profile defaults to `chatgpt-voice` under the dashboard data directory. The feature is enabled when both executable paths are configured. Host wrappers that call `createDashboard()` should call `dashboard.attachVoice(server)` on each HTTP listener.

Serve Drift over trusted HTTPS on your private network. Sign in to Drift admin, open the ChatGPT panel, and select **Start voice**. If prompted, follow the OpenAI device sign-in link and enter the displayed code. This route uses a temporary voice thread with a linked ChatGPT account. Recent reply audio stays in browser memory for **Play reply**. **Enable wake phrase** starts the session when you say “Hey ChatGPT” while Drift is visible. The waves follow mic and reply audio, and **Test speakers** checks playback in the current browser.

### Open the official client

Open the **ChatGPT** tab or swipe left from the dashboard. In the tab, tap **Enable wake phrase** and return to the dashboard. Say **“ChatGPT”** or **“Hey ChatGPT”** to slide back into the ChatGPT tab. The listener runs on the tablet and releases its microphone before launch. The Android launcher and Fully Kiosk PLUS can open the official app automatically. In a standard browser, tap **Open ChatGPT** from the tab to start Voice.

Sign in to the official ChatGPT app and allow its microphone permission. Wait until Voice is listening, then speak. Your signed-in account handles the conversation and shows supported Live visuals in ChatGPT. To keep the conversation going when you return to the dashboard, enable **Background conversations** under **Settings → Voice**. Re-enable the dashboard wake phrase after ending a conversation. [ChatGPT Voice](https://help.openai.com/en/articles/20001274-chatgpt-voice)

Copy a reply from your ChatGPT conversation and tap **Paste response** in the dashboard’s ChatGPT tab. If your browser asks you to paste manually, use the text field and select **Show response**. In the Android launcher, you can also share selected reply text to **Tablet Dashboard**. The **Response** panel renders headings, lists, quotes, tables, links, and code blocks from the Markdown you provide. **Markdown source** shows the original text. Images referenced in a response are links, and saved images can be opened in **Visuals**. The dashboard keeps up to 131,072 characters on the device until you clear, replace, or reload the panel. Live replies continue to appear in the official ChatGPT app. [Using the ChatGPT mobile app](https://help.openai.com/en/articles/20001723-using-the-new-experience-in-the-chatgpt-mobile-app)

The dashboard’s **Visuals** panel can display a PNG, JPEG, WebP or GIF up to 16 MB via **Choose image**. Save an image or chart from ChatGPT first, or share the image to **Tablet Dashboard** on Android when that share option is available. The preview stays on the device until you clear it, replace it or reload the dashboard. [Saving and sharing ChatGPT images](https://help.openai.com/en/articles/11084440-images-in-chatgpt)

### Android

1. Install the [official ChatGPT app](https://play.google.com/store/apps/details?id=com.openai.chatgpt), sign in, and start Voice once to grant microphone access. In **Settings → Voice**, enable **Start with Voice** if your app offers it. Opening to a new or empty chat starts Voice automatically. If ChatGPT reopens an existing chat, select its Voice button.
2. Install the **Tablet Dashboard** Android app and enter your dashboard’s trusted HTTPS address. If the dashboard currently uses an HTTP LAN address, serve it over HTTPS with your reverse proxy or [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve). Press Android Back from the first dashboard screen to edit the address. The launcher opens ChatGPT’s Android Assist activity when available and otherwise opens the ChatGPT app normally.
3. In the **ChatGPT** tab, use **Open ChatGPT** or tap **Enable wake phrase** and grant the dashboard microphone access. The offline recognizer may fetch an approximately 41 MB English model the first time and cache it on the server and tablet. The launcher requests a side-by-side ChatGPT window on wide tablets running Android 12L or newer. Android decides whether ChatGPT opens alongside the dashboard or full-screen. [Vosk browser recognizer](https://github.com/ccoreilly/vosk-browser) · [Android multi-window mode](https://developer.android.com/develop/ui/views/layout/support-multi-window-mode)

If you already use Fully Kiosk PLUS, you can use it in place of the Android dashboard app. Enable **Advanced Web Settings → Enable JavaScript Interface**, restrict Fully’s URL whitelist to your trusted dashboard, and allow `com.openai.chatgpt` in your kiosk app list if your lock mode requires it. The dashboard will expose the same app and wake controls. Regular browsers link to ChatGPT.com. [Fully Kiosk JavaScript interface](https://www.fully-kiosk.com/docs/en/api/javascript) · [Running other apps in Fully](https://www.fully-kiosk.com/docs/en/faq/otherapps)

Build the Android app with JDK 17, Android SDK 35, and Build Tools 35.0.0 installed and `ANDROID_HOME` set. From the repository root run `cd android && ./gradlew assembleDebug`. Install `app/build/outputs/apk/debug/app-debug.apk` on the tablet. The launcher supports Android 8 and newer. For wake detection, use an up-to-date Android System WebView.

### iPad

1. In Apple Shortcuts, create **Dashboard Voice**. Add **Open URLs** with your dashboard address ending in `/#chatgpt`, followed by ChatGPT’s **Start voice conversation** action. Run it once to confirm both actions.
2. In **Settings → Accessibility → Vocal Shortcuts**, select that shortcut and train the phrase **“ChatGPT”**. Vocal Shortcuts listens while the dashboard is on screen. The ChatGPT tab’s **Start voice shortcut** link runs the same shortcut by name. [Apple Vocal Shortcuts](https://support.apple.com/en-mt/guide/ipad/ipaddc8c53732/27/ipados/27) · [Apple Shortcuts URLs](https://support.apple.com/en-bw/guide/shortcuts/apd624386f42/10.0/ios/27)

## Persistence, backups and recovery

Admin changes finish saving before reporting success. Saves serialize, fsync a temporary file and atomically replace `db.json`; `db.json.bak` contains the previous successful snapshot. Telemetry and external caches checkpoint every 15 seconds, so abrupt shutdown can lose recent transient readings. The `.bak` file is a rotating previous snapshot, **not** a backup history. Keep separate backups of the whole data directory, which contains account hashes and private calendar settings.

Before upgrading from either earlier dashboard branch, stop the server and back up the entire data directory using the procedure below. Reinstall locked server packages (`npm ci`) and agent requirements in the appropriate venv, rebuild/restart Docker if used, then reload admin and the kiosk. Recheck `PC_ALLOW_IP`: its default permits only `192.168.50.2`, including for older Linux/localhost installs that previously accepted other senders.

Migration retains accounts, settings, tasks, named/legacy timers and earlier branch feature data (recurrence/order/priority/schedules, note, routines and display settings). Missing feature fields receive defaults and malformed legacy feature shapes are sanitized; migration does not silently cap user-authored arrays. An older calendar cache with unknown source provenance is cleared once and rebuilt on refresh. Keep the pre-upgrade backup for rollback: restoring older application code alone does not restore the earlier database snapshot.

Admin's portable **Export JSON** is `tablet-dashboard-v2`: it contains tasks, timers, note, routines and display settings. It excludes accounts/password hashes, calendar URLs/settings/caches and source provenance, weather/PC/media telemetry, and sessions. Authenticated import validates the complete payload before replacement, regenerates item IDs and preserves explicit task order. A v2 import replaces those five content resources while retaining the current account and calendar connection; a v1 import retains existing note/routines. Invalid imports and failed saves keep the prior state. Exported authored text and display preferences may still be personal: protect the file. Export/import is a content transfer tool, **not a full backup or credential recovery method**.

To take a consistent backup, stop the server (for Compose: `docker compose stop dashboard`), copy the entire configured data directory to a protected backup location, then restart. Do not run a second writer during backup or recovery. Keep backup permissions restricted.

At startup, a missing/corrupt primary recovers automatically from a valid `db.json.bak`. A corrupt primary is retained as `db.json.corrupt-<timestamp>`. If existing primary/backup files are both invalid, startup fails and preserves them. Stop the server, copy the entire damaged directory aside, restore a known-good `db.json` and its matching backup from your independent backup, verify ownership/write permissions, then restart and check the logs and admin data. Restoring an older backup also rolls back its tasks, timers, settings and credentials. **Do not delete the database to fix corruption or login problems.**

There is no built-in password-reset screen or command. A stored account cannot be overridden by environment variables. If credentials are lost, retain the database and recover from a protected backup with known credentials; do not clear all data or remove account fields from a live file. Session tokens are in memory, so sign in again after a server restart.

## API reference

Public read and telemetry routes retain their trusted-network semantics. Protected routes accept `Authorization: Bearer <token>`; scripts may also use HTTP Basic with a valid stored account (or the legacy environment account before setup).

| Method | Endpoint | Result / request |
|---|---|---|
| GET | `/api/health` | `{ok, now, sseClients, pcAgeSec}`; server health, not hardware health |
| GET | `/api/snapshot` | Current state, server `now`, configured `timeZone` |
| GET | `/api/stream` | SSE snapshots and resource updates, with heartbeat comments |
| GET / POST | `/api/pc` | Latest sample / exact-`PC_ALLOW_IP` peer submission; nullable measurements and disk array |
| GET / POST | `/api/now-playing` | Transient media state with `stale` / exact-`PC_ALLOW_IP` peer submission |
| GET | `/api/todos` | Task array |
| POST | `/api/todos` | Protected: `{text, repeat?, priority?, dueAt?, dueTime?, dueWeekday?}` |
| PATCH / DELETE | `/api/todos/:id` | Protected: edit text/done/repeat/priority/schedule/order; `moveToday` / `moveTomorrow` actions; delete |
| GET / POST | `/api/note` | Note / protected `{text}` save |
| GET / POST | `/api/routines` | Routine array / protected `{name, repeat}` creation |
| PATCH / DELETE | `/api/routines/:id` | Protected: `{name?, repeat?}` / delete |
| POST | `/api/routines/:id/items` | Protected: `{text}` new step |
| PATCH / DELETE | `/api/routines/:id/items/:itemId` | Protected: `{text?, done?}` / delete step |
| GET / POST | `/api/display` | Preferences / protected mode, textSize, visibility, privacy, quiet hours and empty-message settings |
| GET / POST | `/api/export` / `/api/import` | Protected: download v2 content / replace content from valid v1/v2 export |
| GET | `/api/timers` | Sorted named timer array |
| POST | `/api/timers` | Protected: `{name, type, color?, days/date/targetAt}` for long; `{name, type:"short", hours/mins or atTime, color?}` for short |
| PATCH / DELETE | `/api/timers/:id` | Protected: `{name?, done?, color?, action?}` / delete; restart may supply `hours`, `mins` |
| POST | `/api/timers/long`, `/api/timers/short` | Protected legacy compatibility endpoints |
| GET / POST | `/api/time` | Timezone/offset/dashboard epoch / protected `{datetime}`, `{offsetSec}` or `{action:"reset"}` |
| POST | `/api/setup` | First stored account only: `{user, pass}` → token |
| POST | `/api/login`, `/api/logout` | `{user, pass}` → token / revoke supplied bearer token |
| GET | `/api/me` | `{loggedIn, needsSetup}` |
| GET | `/api/weather` | Cached weather with update/attempt times, error and stale state |
| GET | `/api/calendar` | `{next, upcoming, updatedAt, attemptedAt, error, stale, configured}` |
| GET / POST | `/api/settings` | Protected: read / save `{icsUrl}`; empty URL disconnects |

Validation errors return 400, item-capacity limits 409, unauthorized admin changes 401, rejected telemetry peers 403, and failed durable writes 500. Calendar settings refresh can return 502 after saving the URL, or 409 if a newer request superseded it. Clients must check HTTP status as well as response JSON.

## Troubleshooting and checks

- **PC stale/unavailable:** inspect agent logs; check `SERVER`, network reachability, `INTERVAL`, and the server's exact `PC_ALLOW_IP` (403 means source-IP mismatch). A health GET from the agent host tests reachability without sending telemetry. Missing GPU/temperature support is normal and remains unavailable.
- **Now Playing missing:** check the Windows agent log, CPython 3.11/winsdk installation, `MEDIA_ENABLED`, allowed source IP and the app's SMTC support in the signed-in session. Linux/newer-Python telemetry-only installs leave media unavailable; media expires after 30 seconds without a successful refresh.
- **Login fails:** first boot requires setup; later boots require the stored account. Changing environment credentials does not reset it. See backup/recovery above.
- **Calendar/weather warning:** check outbound connectivity and server logs. Last successful cached values can remain visible during a failure.
- **Write failure/startup refuses data:** preserve primary/backup files, inspect filesystem permissions, free space and recovery logs. Never reset data as a first troubleshooting step.
- **Port already in use:** change `PORT` in `.env`, then restart; Compose uses that value for its host port mapping.

Run the regression suites from the repository root:

```bash
npm ci
npm test
python3 -m pip install -r agent/requirements.txt
python3 -m unittest discover -s agent/tests -v
# Equivalent Python shortcut on Linux: npm run test:agent
docker compose config --quiet
```

Tests use temporary databases and fake weather/calendar/hardware/network boundaries. They do not contact a live calendar, read host hardware or send telemetry. CI runs the Node 24 suite and Python 3.11 agent tests on Linux, including mocked Windows SDK/native regression cases. This does not exercise real Windows hardware, SMTC, physical alarm audio or a Windows CI runner. Multi-device reporting, additional GPU backends and password-management workflows remain future work; they are not part of the current UI.
