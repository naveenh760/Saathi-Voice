# SaathiVoice — High-Level Implementation Design

**SaathiVoice** is a mobile-first (`max-width: 430px`), voice-first companion designed for two Indian user groups: non-mobile-savvy elders (60+) and elders with Alzheimer's, dementia, or visual impairments. A family caretaker configures personal context once, and the elder operates everything eyes-free through speech, audio cues, and haptic feedback.

---

## 1. High-Level Architecture

The system follows a lightweight, keyless local client–server architecture that runs cleanly in Docker on port `3000` with automatic browser fallback when offline.

```mermaid
flowchart LR
    UI["Elder & Caretaker UI (430px Mobile Web App)"]
    Capture["Mic Capture & 3s Silence Detector (Web Speech Fallback)"]
    Server["Local Python Server (:3000)"]
    STT["Faster-Whisper STT (Auto English/Hindi)"]
    TTS["Piper VITS TTS (0.85x Hindi & English)"]
    NLU["Semantic Intent & Context Engine"]
    State["Flow State Machine & localStorage Cache"]

    UI --> Capture
    Capture -- "Audio" --> Server
    Server --> STT
    STT -- "Transcript + Language" --> NLU
    Capture -- "Offline Fallback" --> NLU
    State -- "Places, Contacts, Memory Vault" --> NLU
    NLU --> State
    State -- "Localized Text" --> Server
    Server --> TTS
    TTS -- "Audio Reply" --> UI
```

---

## 2. User Experience & Modes

### Elder Mode (Default)
- **Visual Accessibility:** High-contrast dark theme (`#0F172A` background, `#FFFFFF` and `#FACC15` text, `24px+` typography, `28px` Memory Vault answers) with zero menus or text inputs.
- **Screen Layout:**
  - **Top 10%:** Status indicators (active languages `EN • हिं`, offline/SMS-ready badge, active alarm pill, visual haptic pulse) and a `Caretaker` lock button requiring a **3-second press-and-hold** plus PIN `1234`.
  - **Center 75%:** Full-width tappable voice canvas (`Tap & Speak` → `Listening...` → `Thinking...` → `Speaking...`) paired with a persistent **live spoken-text bar** pinned above all overlays so users immediately see what the app hears and confirms.
  - **Bottom 15%:** Full-width solid red `SOS` button that triggers emergency dispatch with zero confirmation.

### Caretaker Hub & Demo Controls
- **Caretaker Hub:** Provides editable setup for saved places, contacts (with relationship aliases and emergency flags), Memory Vault facts, active alarms/rides, and a real-time Activity Log persisted in `localStorage`.
- **Demo Controls:** Available in a collapsible desktop side drawer and inside Caretaker Hub (never visible on mobile Elder Mode) to simulate English, Hindi, and Hinglish flows plus `Noisy Input` and `Offline Mode` toggles.

---

## 3. Voice, Language & Haptic Pipeline

- **Speech Capture & 3-Second Patience:** Opening the mic plays a soft chime, vibrates once, and monitors audio energy. After speech starts, it waits for **3 seconds of silence** before finalizing so slow or hesitant speakers are not cut off; users can also tap the canvas to send immediately. Progressive snapshots stream preview text onto the screen while speaking.
- **Speech Synthesis (`0.85x`):** Replies are generated locally by open-source **Piper VITS** neural models (Hindi Devanagari and Indian English) slowed to `0.85x` for elder comprehension, with Web Speech `speechSynthesis` as an offline fallback.
- **Haptics:** `1` pulse = mic open, `2` pulses = action confirmed, `3` pulses = error, noise retry, or SOS.
- **Extensible Language Design:** The current demo ships with **English**, **Hindi**, and **Hinglish** active end-to-end. A modular language registry separates voice models, NLU detectors, and localized response packs so regional languages (Kannada, Tamil, Marathi, Telugu) can be plugged in without architectural changes.

---

## 4. Core Voice Flows & Safety Handling

1. **Book Cab Home:** Reads mock GPS (`MG Road Metro`) and saved `Home` address (`Indiranagar`), prompts with giant `YES`/`NO` buttons + reopened mic, confirms booking (`KA-01-AB-1234 • 4 mins`), and logs a caretaker alert.
2. **Call by Relationship:** Resolves family roles (`beta` → `Rahul`, `beti` → `Priya`, `doctor` → `Dr. Sharma`) and displays a full-screen `Calling` card with an `End Call` button.
3. **Lost / Emergency SOS:** Triggers immediately from voice or the red `SOS` button without confirmation, captures GPS, shows a calm steady amber confirmation screen (`Location sent to Rahul & Priya`), and logs an urgent online/SMS-fallback alert.
4. **Memory Vault Recall:** Semantically matches personal facts (medicines, keys, visitors) and reads them aloud with a large `Repeat` button. Missing facts are never invented—the app offers to call the primary caretaker instead.
5. **Everyday Action (Alarm):** Parses spoken times (e.g., `Shaam 6 baje` / `6 PM`) and sets a local device alarm.
6. **Failure & Offline Recovery:** Low-confidence/noisy speech triggers `Didn't catch that` and reopens the mic; medium confidence asks a single `YES`/`NO` check; 1st unrecognized input offers 3 giant choices; 2nd consecutive failure offers a human fallback call to `Rahul`. Offline mode keeps Memory Vault recall and SMS-style SOS active while guiding failed cab requests to call `Rahul`.

---

## 5. API Endpoints & Deployment

- **`GET /api/health` (and `/health`):** Reports server readiness, active STT/TTS engines, active languages, and planned extensible languages.
- **`POST /api/stt`:** Accepts recorded audio (`WebM`, `WAV`, `Ogg`, `MP4`) and an optional language hint; runs Faster-Whisper (`small`, `int8`) with VAD and returns the transcript, detected language, and confidence score.
- **`POST /api/tts`:** Accepts text, target language, and playback speed (`0.85`); returns synthesized `audio/wav` audio or `503` if local models are unavailable so the client falls back cleanly.
- **Containerized Startup:** Packaged with Docker Compose on port `3000` with zero API keys or `.env` files required, downloading the open-source Whisper and Piper Hindi/English models automatically during image build.
