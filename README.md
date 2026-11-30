# SaathiVoice — Eyes-Free Multilingual Voice Companion

> **Scaler × Wispr Flow — Build for Bharat (Round 2 Prototype)**  
> **Theme:** Everyday Access for All

**SaathiVoice** is a mobile-first (`max-width: 430px`), voice-first web app built for two underserved Indian user groups:
1. **Non-mobile-savvy elders (60+)** who struggle with multi-step menus and English typing.
2. **Elders with Alzheimer's / dementia and blind or visually impaired users** who cannot rely on visual navigation or interface memory.

A family caretaker sets up personal details once; the elder operates everything by tapping anywhere on the center canvas and speaking naturally in **English** or **Hindi** (including natural Hinglish code-mixing). The voice architecture is modular and **extensible to additional Indian languages** (Kannada, Tamil, Marathi, Telugu) via `LANGUAGE_REGISTRY` in [voice_engine.py](voice_engine.py) and [js/i18n.js](js/i18n.js).

---

## AI Hosting Modes (Caretaker Hub → Settings)

SaathiVoice starts fast in **Cloud Hosted mode by default** (no ~1.7 GB model downloads during build) and supports downloading the full offline neural stack on demand from **Caretaker Hub → Settings**:

### 1. Cloud Hosted / API Key Mode *(Default — Requires `SARVAM_API_KEY`)*
- Powered by **Sarvam AI** (`saaras:v4` STT, `bulbul:v4-flash` TTS, and `sarvam-105b` LLM) — **no local model inference downloads required**, built for lighter devices (`2–4 GB RAM` phones) with an active internet connection.
- **API Key Configuration Required:** Configure `SARVAM_API_KEY` on the server via `.env` so Cloud Hosted mode works:
  ```bash
  cp .env.example .env
  # Edit .env and set: SARVAM_API_KEY=your_sarvam_api_key
  ```
- Optional overrides in `.env`: `SAATHIVOICE_SARVAM_STT_MODEL`, `SAATHIVOICE_SARVAM_TTS_MODEL`, `SAATHIVOICE_SARVAM_LLM_MODEL`.
- `.env` is ignored by both `.gitignore` and `.dockerignore` so keys are only read server-side and never exposed to the browser or committed to git.

### 2. On-Device Local Mode *(Zero API Keys — On-Demand ~1.7 GB Download)*
- **Requires ~1.6–1.7 GB model download** (`faster-whisper-small` STT, `Piper VITS` Hindi & English TTS, and `Qwen2.5-1.5B-Instruct` `Q4_K_M` LLM).
- If you do not configure a Cloud API key (or want 100% offline/private inference):
  1. Hold **Caretaker** for **3 seconds** (or focus + press `Enter`) and enter PIN **`1234`**.
  2. Open **Settings** and click **`⬇️ Download Local Models (~1.7 GB)`**.
  3. Models download into the persistent `saathivoice_models` Docker volume (`/app/models`) with live progress and activate automatically once warmed.
- Designed for phones/hosts with at least **6 GB RAM** and **3.5–4 GB free storage**.

---

## One-Command Docker Startup

`docker compose up --build` builds a lightweight image without pre-downloading the 1.7 GB local models, and forwards any `SARVAM_API_KEY` from `.env` if present:

```bash
docker compose up --build
```

Then open **[http://localhost:3000](http://localhost:3000)** (health check: `http://localhost:3000/api/health`, tool registry: `http://localhost:3000/api/tools`). Demo Controls show the active stack (`☁️ Sarvam Cloud Stack`, `⚠️ Cloud Default (No API Key)`, or `🟢 Local Neural Stack` once downloaded in **Settings**).

*(Optional: to automatically download local models on startup instead of using the UI button, set `SAATHIVOICE_AUTO_DOWNLOAD=1` in `.env`, or build with `--build-arg PRELOAD_LOCAL_MODELS=1`. When offline without downloaded models or API keys, SaathiVoice falls back gracefully to the browser Web Speech API.)*

---

## Local Python Startup (Without Docker)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pip install -r requirements-cloud.txt   # Required for Sarvam Cloud API mode
python server.py
```

Configure `.env` (`cp .env.example .env` and set `SARVAM_API_KEY`) for Cloud mode, or click **Settings → Download Local Models** in the web UI (or run `python setup_models.py`) to download the offline models.

Open **[http://localhost:3000](http://localhost:3000)**.

---

## Features & Voice Flows

### 1. Elder Mode (Default)
- High-contrast dark UI (`#0F172A`, `#FFFFFF`, `#FACC15`, `24px+` fonts), zero menus or text inputs.
- **Top 10%:** `Caretaker` lock button — requires a **3-second press-and-hold** plus PIN **`1234`**.
- **Center 75%:** Full-width tappable voice canvas (`Tap & Speak` → `Listening...` → `Thinking...` → `Speaking...`) with a **3-second silence timeout**, `0.85x` speech playback, soft Web Audio chimes, and `navigator.vibrate` haptics (`1` = mic open, `2` = confirmed, `3` = error / SOS).
- **Bottom 15%:** Solid red `SOS` button (instant emergency alert, zero confirmation).

### 2. Caretaker Hub (`localStorage`)
Pre-loaded with editable personal context:
- **Places:** `Home` = `42, 4th Cross, Indiranagar, Bengaluru`
- **Contacts:** `Son` = `Rahul (+91 98765 43210)`, `Daughter` = `Priya (+91 98765 11223)`, `Doctor` = `Dr. Sharma`; Emergency = `[Rahul, Priya]`
- **Memory Vault:** Evening BP medicine (`Telma 40...`), Spare keys (`Top blue drawer next to TV`), Today's visitor (`Priya at 7 PM`)
- **Activity Log:** Real-time feed of voice commands, cab bookings, calls, alarms, and SOS alerts

### 3. Five End-to-End Voice Flows
1. **Book Cab Home:** *"Mujhe ghar jana hai, cab book kar do"* / *"Book a cab home"* → Giant `YES`/`NO` confirmation → `Cab Booked • 4 mins • KA-01-AB-1234` + caretaker alert.
2. **Call by Relationship:** *"Mere bete ko phone lagao"* / *"Call my son"* → Maps relationship → `Calling Rahul` screen + `End Call`.
3. **Lost / Emergency SOS:** *"Main rasta bhool gaya hoon"*, *"Help"*, or tapping `SOS` → Calm steady amber screen (`Location sent to Rahul & Priya`) + urgent log.
4. **Memory Vault Recall:** *"Meri shaam ki BP dawai kaunsi hai?"* → `28px` answer + `Repeat` button (never invents missing facts; offers to call Rahul instead).
5. **Everyday Action (Alarm):** *"Shaam 6 baje ka alarm laga do"* → Sets local alarm with chime & spoken confirmation.

### 4. Extensible Language Architecture
- **Active in Demo:** English (`en`), Hindi (`hi`), and Hinglish (`hinglish`).
- **Extensible Registry:** New languages plug into `LANGUAGE_REGISTRY` ([voice_engine.py](voice_engine.py)), `PIPER_VOICES` ([setup_models.py](setup_models.py)), `LANGUAGE_PACKS` ([js/i18n.js](js/i18n.js)), and `LANGUAGE_DETECTORS` ([js/nlu.js](js/nlu.js)). Planned additions (Kannada, Tamil, Marathi, Telugu) are surfaced directly in the app's language status indicator.

---

## Documentation

- **[Current Implementation Document](docs/IMPLEMENTATION.md)** — Architecture diagram, module breakdown, UI modes, voice/haptic pipeline, NLU rules, HTTP APIs, and `localStorage` schemas.
- **[Prototype to Production Guide](docs/PRODUCTION_ROADMAP.md)** — Engineering roadmap covering live GPS/cab/telephony/SOS integrations, streaming regional ASR/TTS, constrained LLM guardrails, remote Caretaker sync, DPDP privacy, and Capacitor mobile rollout.

