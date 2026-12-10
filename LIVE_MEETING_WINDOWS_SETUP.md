# MetaMate — Real-Time Live Google Meet Setup (Windows)

This guide runs the **visible Playwright Google Meet agent**, **Gemini Live API (`gemini-4-live` v1beta)**, **bidirectional Windows audio routing (VB-Cable)**, **live shared-screen understanding**, and **React + Vite Live Meeting Console** on Windows without Docker or Kubernetes.

## 1. Prerequisites on Windows
1. **Python 3.11+** (`python --version`)
2. **Node.js 20+** (`node --version`)
3. **VB-Audio Virtual Cable** (free virtual audio driver from `vb-audio.com/Cable/`) so Google Meet audio routes cleanly into MetaMate (`CABLE Output`) and MetaMate's Gemini Live voice injects directly into Google Meet's microphone (`CABLE Input`) without acoustic echo.
4. Set `GEMINI_API_KEY` in `.env` (keep keys strictly on the backend).

## 2. Backend Setup & Run (PowerShell — Terminal 1)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
playwright install chromium
$env:GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
$env:PLAYWRIGHT_HEADLESS="false"
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Verify diagnostics:
```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/live-console/diagnostics
```

## 3. Frontend & Node Runtime (PowerShell — Terminal 2)
```powershell
npm install
$env:GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
npm run dev
```

Open **http://localhost:3000/dashboard/live-console**.

## 4. Windows Audio Routing for Real Bidirectional Google Meet Calls
1. In the visible Playwright Chromium window launched by MetaMate, open Google Meet Settings -> Audio:
   - **Microphone**: `CABLE Input (VB-Audio Virtual Cable)`
   - **Speakers**: `CABLE Input` / Virtual output routed to `CABLE Output` (or Windows Volume Mixer -> assign Chromium output to `CABLE Input` and input to a second virtual cable / mic).
2. In **Live Meeting Console**:
   - Select **Local Windows Playwright Engine** (shows `ONLINE`).
   - Pick `CABLE Output` as **Meeting Audio Input** and `CABLE Input` as **Voice Output to Meet**.
3. If you are testing from the AI Studio cloud preview (where local Chromium & VB-Cable are not present), select **Browser Media Bridge + Gemini Live API**, open the Google Meet link in a browser tab, click **Start Meeting**, and click **Capture Meet Tab Audio & Screen** (check **"Share tab audio"**) to stream real audio and shared-screen frames into server-side Gemini Live API.

## 5. End-to-End Two-Participant Live Test Checklist
1. Create a real Google Meet room as Participant 1 (Host).
2. Paste the `https://meet.google.com/xxx-xxxx-xxx` link in **Live Meeting Console**, pick Product, Role, and Voice, and click **Start Meeting**.
3. Observe visible Chromium opening Google Meet and requesting admission (MetaMate never bypasses sign-in or waiting rooms).
4. Admit **MetaMate AI** as Host.
5. Verify MetaMate speaks its mandatory AI disclosure introduction.
6. Ask a product question aloud (e.g., *"Can you explain your attendance management system?"*) and verify live transcription, RAG source citation, and spoken voice answer.
7. Share your screen in Google Meet and verify real-time screen analysis updates only when content changes.
8. Request a live software demonstration (*"Yes, show me"*) and verify non-destructive Playwright execution + human approval gate on sensitive requests.
9. Click **Human Takeover**, confirm MetaMate silences immediately, then click **End Meeting & Generate Report** and verify the saved report in **Meeting Reports**.
