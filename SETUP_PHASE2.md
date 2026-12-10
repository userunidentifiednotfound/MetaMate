# MetaMate — Phase 2 Setup & Local Execution Guide (Windows)

This guide explains how to configure Google Cloud OAuth 2.0, set environment variables, run the **Python FastAPI + SQLite + APScheduler + Playwright** meeting automation backend alongside the **React + Vite** frontend on Windows 10/11, and run all 10 Phase 2 test scenarios.

---

## Architecture Overview

MetaMate Phase 2 provides two synchronized layers:

1. **AI Studio Live Preview (`server.ts` + React Frontend)**:
   - Runs directly on port `3000` with **real Google Calendar OAuth 2.0** (least-privilege `calendar.events.readonly` scope via Firebase Auth), **SQLite persistence**, **real-time WebSockets (`/ws/meetings`)**, **manual Google Meet validation**, **duplicate session prevention**, **pre-meeting briefings**, and **emergency disconnect controls**.
2. **Local Windows Automation Runner (`/backend/`)**:
   - Python **FastAPI** + **SQLite** + **APScheduler** + **Playwright Chromium** for authorized local browser attendance on `https://meet.google.com`, with **Fernet-encrypted OAuth refresh tokens** at rest.

---

## 1. Prerequisites (Windows 10 / 11)

- **Python 3.11+** (verify with `python --version`)
- **Node.js 20+** (verify with `node --version`)
- **Google Cloud Console** account with access to enable the Google Calendar API
- No Docker, no Kubernetes, and no Redis required.

---

## 2. Google Cloud OAuth 2.0 Configuration

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Navigate to **APIs & Services → Library**, search for **Google Calendar API**, and click **Enable**.
3. Navigate to **APIs & Services → OAuth consent screen**:
   - Choose **External** (or Internal for Workspace orgs).
   - App name: `MetaMate`
   - Add the minimum required scope:
     `https://www.googleapis.com/auth/calendar.events.readonly`
   - Add your Google account email under **Test users** while in Testing mode.
4. Navigate to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized JavaScript origins:
     - `http://localhost:3000`
     - `http://localhost:8000`
   - Authorized redirect URIs:
     - `http://localhost:8000/api/auth/google/callback`
5. Copy the generated **Client ID** and **Client Secret** (never commit them to Git).

---

## 3. Environment Variables

Copy `.env.example` to `.env` in the project root and populate the values:

```powershell
Copy-Item .env.example .env
```

Generate a 32-byte Fernet encryption key for encrypting OAuth refresh tokens at rest:

```powershell
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Fill in `.env`:

| Variable | Description | Example |
| :--- | :--- | :--- |
| `GOOGLE_CLIENT_ID` | Google Cloud OAuth 2.0 Client ID | `12345.apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | Google Cloud OAuth 2.0 Client Secret | `GOCSPX-...` |
| `GOOGLE_REDIRECT_URI` | FastAPI OAuth callback URL | `http://localhost:8000/api/auth/google/callback` |
| `METAMATE_TOKEN_ENCRYPTION_KEY` | Fernet Base64 encryption key | Generated above |
| `METAMATE_FRONTEND_ORIGIN` | Allowed CORS frontend URL | `http://localhost:3000` |
| `METAMATE_DB_PATH` | SQLite database file path | `./metamate_phase2.db` |
| `METAMATE_APPROVED_MEETING_DOMAINS` | Strict Playwright allowlist | `meet.google.com` |
| `PLAYWRIGHT_HEADLESS` | Show Chromium window (`false`) or run headless (`true`) | `false` |

---

## 4. Install & Run Python FastAPI + Playwright Backend (Windows PowerShell)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
playwright install chromium
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

FastAPI docs will be available at `http://localhost:8000/docs` and live WebSocket updates at `ws://localhost:8000/ws/meetings`.

---

## 5. Run the Frontend + Express Preview Server (Windows PowerShell)

Open a second PowerShell terminal in the project root:

```powershell
npm install
npm run dev
```

Open `http://localhost:3000` in your browser and navigate to **Dashboard → Meetings**.

---

## 6. Running the 10 Phase 2 Test Scenarios

From inside `backend` with your virtual environment activated:

```powershell
pytest -v tests/test_phase2.py
```

### Covered Scenarios
1. **Google Calendar Connection** — verifies encrypted Fernet refresh token persistence in SQLite.
2. **Calendar Event Synchronization** — verifies Google Meet URL extraction and event selection.
3. **Manual Meet Link Validation** — enforces `https://meet.google.com/xxx-xxxx-xxx` allowlist.
4. **Future Meeting Scheduling** — confirms future meetings are not launched early.
5. **Automatic Meeting Launch** — verifies scheduler launch and clean completion transition.
6. **Waiting Room Handling** — confirms waiting room admission is respected and never bypassed.
7. **Failed Meeting Connection** — verifies retry exhaustion logs error and sets status to `Failed`.
8. **Duplicate Meeting Prevention** — blocks duplicate scheduled/active sessions on the same Meet link.
9. **Manual Agent Termination & Emergency Stop** — verifies immediate graceful disconnect.
10. **Calendar Disconnection** — verifies OAuth token purge and cached calendar event removal.

---

## 7. Compliance & Safety Boundaries

- MetaMate **never** bypasses Google Meet waiting rooms or login/authentication walls.
- MetaMate **never** impersonates another participant; display name and introduction message always identify the agent transparently as an AI representative.
- Audio and video capture remain disabled unless explicitly disclosed and authorized.
- Phase 3 capabilities (live conversational voice AI, live screen understanding, and autonomous interactive product walkthroughs) are intentionally deferred to Phase 3.
