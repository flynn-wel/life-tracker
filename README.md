# LifeTracker & Local Tasks (Phone + PC Offline-First PWA)

An offline-first personal task, asset, and maintenance tracker (**Things / Logs / Triggers / Tasks**) built with React, TypeScript, Tailwind CSS, and Dexie.js (IndexedDB), with **Option 1 Google Drive JSON/JSONL sync**, **dedicated Google Calendar sync**, **`widget-summary.json`** for phone widgets, an ephemeral **Gemini MCP server**, and a **quiet background evaluator**.

## What's Included
- **Phone & PC Dark-Mode PWA:** Midnight Slate & OLED Black dark themes, spacious 4-tab mobile bottom nav, one-tap `+` quick-log/quick-task button, nested parent→child asset cards, and offline service worker.
- **4 Smart Trigger Modes:** `one_time`, `recurring` (time, mileage, or whichever comes first), `check_in` (>60d stale odometer nudge with calculated remaining miles for oil/tire rotation), and `watchlist` (80% lifespan & seasonal checks), each with `who`, `what`, and `how_to` checklists/specs.
- **Option 1 Google Drive Storage (Isolated & Conflict-Free):**
  - Stores plain `things.json`, `triggers.json`, `tasks.json`, `widget-summary.json`, and per-device append-only `logs/YYYY-<device>.jsonl`.
  - **PC:** Sync directly with your local `My Drive\LifeTracker` folder (File System Access API—zero OAuth setup).
  - **Phone & PC:** Sync via Google Drive API using strictly `https://www.googleapis.com/auth/drive.file`, so the app can **only** see/edit its own `LifeTracker/` folder and can never touch or delete anything else on your Drive.
- **Dedicated Google Calendar (`"Life & Maintenance"`):**
  - Uses Google's isolated `https://www.googleapis.com/auth/calendar.app.created` scope to create and update one separate secondary calendar—never touches your personal calendar.
  - Drop the built-in **Google Calendar or Apple Calendar widget** onto your phone home screen for an instant native widget + native reminders!
- **Phone Widget Feed (`widget-summary.json`):**
  - Automatically written to `LifeTracker/widget-summary.json` on every Drive sync and PC check with `{ urgent_count, status_line, top_items }` for iOS Scriptable / Shortcuts or Android KWGT widgets.

## Quick Start (Local Preview)
```bash
npm install
npm run dev
```
Open `http://localhost:5173` and click **Load Demo Car & Home Data** on the **Due & Alerts** tab.

## Deploy to GitHub Pages (Phone + PC Anywhere)
1. Push this repo to GitHub (`main` branch).
2. In your GitHub repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. The included workflow (`.github/workflows/deploy.yml`) automatically runs tests, builds `dist/`, and publishes your HTTPS URL.
4. Open the URL on your phone and tap **Add to Home Screen** (iOS) or **Install App** (Android).

## Google Drive & Calendar API Setup (One-Time, Free)
1. In Google Cloud Console, enable **Google Drive API** and **Google Calendar API**.
2. Create an **OAuth Client ID** (Web application) and add your GitHub Pages origin (e.g., `https://<username>.github.io`) and `http://localhost:5173` under **Authorized JavaScript origins**.
3. Open **Drive & Calendar** (cloud icon) in the app, paste the Client ID once, and use **Sign In & Sync Google Drive** and **Sync Calendar Events**.

## Gemini MCP Server (Desktop)
```bash
node tools/mcp-server.ts --dir "G:\My Drive\LifeTracker"
```

## Quiet PC-Awake Background Checker (Windows Task Scheduler)
Stays completely silent when nothing is due, refreshes `widget-summary.json`, and optionally pushes alerts via `ntfy.sh`:
```bash
node tools/evaluate.ts --dir "G:\My Drive\LifeTracker" --notify-url "https://ntfy.sh/your-private-topic"
```
