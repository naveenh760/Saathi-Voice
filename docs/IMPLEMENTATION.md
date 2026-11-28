# SaathiVoice — Current Implementation Documentation

This document describes the exact architecture, modules, APIs, data schemas, and runtime behavior currently implemented in **SaathiVoice**.

---

## 1. System Overview

SaathiVoice is a mobile-first (`max-width: 430px`), voice-first web application powered by a lightweight Python HTTP server ([server.py](../server.py)) and a vanilla ES-module frontend ([index.html](../index.html), [js/](../js/)). It runs 100% locally with **zero API keys** and **zero `.env` configuration required**.

```mermaid
flowchart TD
    User["Elder / Caretaker Browser UI (430px Mobile Shell)"]
    Mic["MediaRecorder + 3s RMS Silence Detector (js/speech.js)"]
    WebSpeech["Browser Web Speech Fallback (SpeechRecognition / speechSynthesis)"]
    Server["Python ThreadingHTTPServer :3000 (server.py)"]
    Whisper["Faster-Whisper small int8 (/api/stt)"]
    Piper["Piper VITS hi_IN & en_US (/api/tts)"]
    NLU["Semantic NLU & Language Detector (js/nlu.js)"]
    I18N["Localized & Devanagari TTS Packs (js/i18n.js)"]
    State["Voice State Machine & Flow Overlays (js/app.js)"]
    Store["localStorage Persistence & Offline Cache (js/store.js)"]

    User --> Mic
    Mic -- "Audio Blob (WebM/WAV)" --> Server
    Server --> Whisper
    Whisper -- "Transcript + Lang + Confidence" --> NLU
    Mic -- "Fallback when offline/missing" --> WebSpeech
    WebSpeech --> NLU
    Store -- "Places, Contacts, Memory Vault" --> NLU
    NLU --> State
    State --> I18N
    I18N -- "Devanagari / English text" --> Server
    Server --> Piper
    Piper -- "WAV audio (0.85x speed)" --> User
    State --> Store
```

---

## 2. File & Module Breakdown

| File | Responsibility |
| :--- | :--- |
| [server.py](../server.py) | `ThreadingHTTPServer` on `0.0.0.0:3000` serving static assets plus `/api/health`, `/api/stt`, and `/api/tts`. Starts a background bootstrap thread if `SAATHIVOICE_AUTO_DOWNLOAD=1` and models are missing. |
| [voice_engine.py](../voice_engine.py) | `VoiceEngine` singleton managing lazy-loaded `faster-whisper` (`small`, `int8`, CPU) and `piper-tts` (`hi_IN-priyamvada-medium`, `en_US-amy-medium`). Defines `LANGUAGE_REGISTRY` and `PLANNED_LANGUAGES`. |
| [setup_models.py](../setup_models.py) | Downloads Piper Hindi/English `.tar.bz2` voice archives and pre-warms `faster-whisper` `small` into `MODELS_DIR` (`./models` or `/app/models`). |
| [index.html](../index.html) | Mobile-first Elder Mode (`10% / 75% / 15%`), PIN modal, Caretaker Hub (`Setup`, `Memory`, `Activity`, `Demo` tabs), and reusable Demo Controls template. |
| [css/styles.css](../css/styles.css) | High-contrast `#0F172A` theme (`#FFFFFF` / `#FACC15`, `24px+` fonts, `28px` Memory Vault answer, steady `#B45309` SOS screen, responsive desktop Demo Controls drawer). |
| [js/app.js](../js/app.js) | Main controller: state machine (`idle`, `listening`, `thinking`, `speaking`, `error`), `#liveTranscriptBar`, 5 voice flows, 3s press-and-hold Caretaker lock + PIN `1234`, local alarm ticker, and Caretaker Hub CRUD. |
| [js/speech.js](../js/speech.js) | `VoiceRecognizer` (MediaRecorder + Web Audio RMS silence detector + progressive 1.6s Faster-Whisper preview + Web Speech fallback), `speakText()` (`/api/tts` WAV playback at `0.85x` + `speechSynthesis` fallback), Web Audio chimes, and `navigator.vibrate`. |
| [js/nlu.js](../js/nlu.js) | Language detection (`en`, `hi`, `hinglish`), hesitation/filler cleaning, yes/no & 3-choice parsing, time expression parser, and Caretaker Hub context-aware intent classification. |
| [js/i18n.js](../js/i18n.js) | `LANGUAGE_CATALOG` (active vs. extensible languages), `LANGUAGE_PACKS` (`hi`, `hinglish`, `en`), and `getTtsMessages()` with Devanagari transliteration (`DEVANAGARI_NAMES`) for natural `piper-hi` speech. |
| [js/store.js](../js/store.js) | `localStorage` persistence (`saathivoice_mode`, `saathivoice_data_v3`) with pre-loaded Indiranagar Home, Contacts, Memory Vault facts, alarms, active cab, and Activity Log. |
| [Dockerfile](../Dockerfile) & [docker-compose.yml](../docker-compose.yml) | Builds `python:3.11-slim` with `libgomp1`, installs `requirements.txt`, downloads models via `setup_models.py`, and exposes port `3000:3000`. |

---

## 3. UI Modes & Interaction Design

### Elder Mode (Default)
- **Top 10% (`.elder-top`):** Displays non-interactive status pills (`EN • हिं` active language badge, `OFFLINE • SMS READY` when offline, upcoming `⏰` alarm badge, visual haptic pulse pill) and the `Caretaker` lock button (`#caretakerLockBtn`). Unlocking requires a **3-second press-and-hold** (`HOLD_DURATION_MS = 3000`, animated SVG progress ring) followed by PIN **`1234`**.
- **Center 75% (`.elder-center`):**
  - **`#liveTranscriptBar`:** Persistent top banner inside the center stage showing live mic level (`#liveLevelMeter`), progressive speech preview while listening, and `"🗣️ You said (EN)"` / `"🗣️ आपने कहा (HI)"` above all active flow overlays.
  - **`.elder-stage-body`:** Houses `#voiceCanvasBtn` (`Tap & Speak` → `Listening...` → `Thinking...` → `Speaking...`) and `#flowOverlay` (for `YES`/`NO`, 3-choice disambiguation, `Cab Booked`, `Calling`, steady amber `SOS`, `Memory Vault` recall, and `Alarm` cards).
- **Bottom 15% (`.elder-bottom`):** Full-width solid red `SOS` button (`#sosBtn`) that triggers Flow 3 immediately without confirmation.

### Caretaker Hub & Demo Controls
- **Caretaker Hub:** 4 tabs (`Setup`, `Memory`, `Activity`, `Demo`) to edit Elder profile, active language (`auto`, `hi-IN`, `en-IN`), saved places, contacts & emergency flags, Memory Vault facts, view the real-time Activity Log, or reset demo data.
- **Demo Controls:** Mounted in a collapsible drawer on desktop (`min-width: 768px`) and inside the `Demo` tab of Caretaker Hub (hidden on mobile Elder Mode). Includes `Noisy Input` and `Offline Mode` toggles, sample buttons across all 5 flows + edge cases in English, Hindi, and Hinglish, and a custom utterance form.

---

## 4. Speech, Haptics & Audio Pipeline

1. **Microphone Capture (`VoiceRecognizer` in [js/speech.js](../js/speech.js)):**
   - Plays a soft Web Audio chime (`playChime("mic")`) and triggers 1 vibration pulse (`[120]`).
   - When `/api/health` reports `stt_ready: true` and `navigator.mediaDevices.getUserMedia` is available, records audio with `MediaRecorder` (`audio/webm;codecs=opus`) and monitors RMS energy every `120ms`.
   - **3-Second Silence Timeout:** Once speech crosses `rms > 0.012`, waits `3000ms` after the last speech frame before stopping (with a `6500ms` initial wait if no speech occurs). Tapping the canvas while listening calls `finishNow()` to transcribe immediately.
   - **Progressive Preview:** Every `1600ms` during active speech, sends a non-blocking snapshot to `POST /api/stt` to show live recognized text in `#liveTranscriptBar`.
   - **Fallback:** Uses Web Speech `SpeechRecognition` (also with a `3000ms` silence timeout) when offline or when `MediaRecorder` / backend STT is unavailable.

2. **Text-to-Speech (`speakText()` in [js/speech.js](../js/speech.js)):**
   - Calls `POST /api/tts` with `{ text, lang, speed: 0.85 }`.
   - `VoiceEngine.synthesize_wav` maps `speed: 0.85` to Piper `SynthesisConfig(length_scale=1/0.85 ≈ 1.18)` and returns PCM WAV audio.
   - Falls back to `window.speechSynthesis` at `rate = 0.85` when offline or if local TTS is unavailable.

3. **Haptic Feedback (`triggerVibration`):**
   - `1` pulse (`[120]`): Mic opened.
   - `2` pulses (`[110, 80, 110]`): Action confirmed (cab booked, call placed, memory recalled, alarm set, PIN accepted).
   - `3` pulses (`[120, 75, 120, 75, 120]`): Noise/error, unrecognized input, wrong PIN, or SOS alert.

---

## 5. Voice Flows & Error-Handling State Machine

1. **Flow 1 — Book Cab Home (`BOOK_CAB`):** Reads mock GPS (`MG Road Metro`) + Caretaker `Home` (`42, 4th Cross, Indiranagar, Bengaluru`), shows giant `YES`/`NO` split buttons, reopens mic. On `YES`, simulates booking (`Cab Booked • 4 mins • KA-01-AB-1234`), notifies primary contact (`Rahul`), and logs event. When offline, offers `YES`/`NO` to call `Rahul` instead.
2. **Flow 2 — Call by Relationship (`CALL_CONTACT`):** Maps `beta`/`bete`/`son` → `Rahul`, `beti`/`daughter` → `Priya`, `doctor` → `Dr. Sharma`, shows full-screen `Calling <Name>` card with `End Call`. Medium-confidence mentions (e.g., `"umm wo... Rahul..."`) ask a `YES`/`NO` check first.
3. **Flow 3 — Lost / Emergency SOS (`SOS`):** Triggered by SOS phrases or red `SOS` button with **zero confirmation**. Displays steady amber screen (`Location sent to Rahul & Priya` with GPS coordinates and online/offline SMS fallback channel) and logs an urgent alert.
4. **Flow 4 — Memory Vault Recall (`MEMORY_RECALL` / `MEMORY_MISSING`):** Scores query tokens against Caretaker Memory Vault items (with mismatch guards such as `"car"` not matching `"Spare keys"`). Matched facts render at `28px` with a `Repeat` button; unmatched facts never hallucinate and offer `YES`/`NO` to call `Rahul`.
5. **Flow 5 — Everyday Action (`SET_ALARM`):** Parses 12/24-hour and Hindi/English time phrases (`Shaam 6 baje`, `6 PM`), saves the alarm to `localStorage`, updates top badge, and checks alarms every 5 seconds in `startAlarmTicker()`.
6. **Noise & Unrecognized Escalation:**
   - Low confidence / empty audio / `Noisy Input` toggle → `Didn't catch that`, gentle retry prompt, reopens mic (capped at 1 automatic noise retry to prevent infinite loops when no mic is attached).
   - 1st unrecognized input → 3 giant choice buttons (`Book Cab Home`, `Call Rahul`, `Memory Vault`) + reopened mic.
   - 2nd consecutive unrecognized input → human fallback (`YES`/`NO` to call `Rahul`).

---

## 6. HTTP API & Storage Schemas

### Endpoints ([server.py](../server.py))
- `GET /api/health` (also `/health`): Returns engine readiness, active languages, and planned extensible languages:
  ```json
  {
    "status": "ok",
    "app": "SaathiVoice",
    "mode": "keyless-local",
    "stt_ready": true,
    "stt_engine": "faster-whisper-small",
    "tts_ready": true,
    "tts_languages": ["hi", "hinglish", "en"],
    "tts_engines": ["piper-hi", "piper-en"],
    "active_languages": ["en", "hi", "hinglish"],
    "planned_languages": [
      {"code": "kn", "name": "Kannada", "status": "planned"},
      {"code": "ta", "name": "Tamil", "status": "planned"},
      {"code": "mr", "name": "Marathi", "status": "planned"},
      {"code": "te", "name": "Telugu", "status": "planned"}
    ]
  }
  ```
- `POST /api/stt`: Accepts raw audio bytes (`audio/webm`, `audio/wav`, `audio/ogg`, `audio/mp4`) with optional `X-Lang-Hint` header (`auto`, `hi-IN`, `en-IN`). Uses a bilingual Devanagari + English `initial_prompt` and returns `{ transcript, language, language_probability, confidence }`.
- `POST /api/tts`: Accepts `{ text, lang, speed }` JSON and returns `audio/wav` bytes (`503` if model unavailable so client falls back gracefully).

### `localStorage` Keys ([js/store.js](../js/store.js))
- `saathivoice_mode`: `"elder"` or `"caretaker"`.
- `saathivoice_data_v3`: JSON object containing `elderName`, `asrLang`, `places[]`, `contacts[]`, `memoryVault[]`, `alarms[]`, `activeCab`, and `activityLog[]` (capped at 80 entries).
