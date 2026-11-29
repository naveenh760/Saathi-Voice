# SaathiVoice — High-Level Implementation Design

**SaathiVoice** is a voice-first companion designed for two Indian user groups: non-mobile-savvy elders (60+) and elders with Alzheimer's, dementia, or visual impairments. A family caretaker configures personal context once, and the elder operates everything eyes-free through speech, audio cues, and haptic feedback.

---

## 1. High-Level Architecture

The system follows a lightweight, keyless local client–server architecture that runs in Docker on port `3000` with automatic browser fallback when offline.

```mermaid
flowchart LR
    UI["Elder & Caretaker Web App"]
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

## 2. Sample Screens & User Modes

### Elder Mode (Default)
- **Voice-First Interaction:** Zero navigation menus or typing required. Users tap to speak (`Tap & Speak` → `Listening...` → `Thinking...` → `Speaking...`), see a live confirmation of what was heard, and can trigger an immediate `SOS` alert without confirmation.
- **Caretaker Lock:** Switching to Caretaker Hub requires a **3-second press-and-hold** on the `Caretaker` lock control followed by PIN `1234`.

| Elder Home (`Tap & Speak`) | Live Transcript & Cab Confirmation | Instant Emergency SOS | Memory Vault Recall |
| :---: | :---: | :---: | :---: |
| ![Elder Mode Home](images/01-elder-home.png) | ![Cab Confirmation](images/02-cab-confirm.png) | ![Emergency SOS](images/03-sos-alert.png) | ![Memory Vault Recall](images/04-memory-recall.png) |

### Caretaker Hub & Demo Controls
- **Caretaker Hub:** Provides editable setup for saved places, contacts (with relationship aliases and emergency flags), Memory Vault facts, active alarms/rides, and a real-time Activity Log persisted in `localStorage`.
- **Demo Controls:** Available in a collapsible desktop panel and inside Caretaker Hub to simulate English, Hindi, and Hinglish flows plus `Noisy Input` and `Offline Mode` toggles.

<p align="center">
  <img src="images/05-caretaker-hub.png" alt="Caretaker Hub Setup" width="320" />
</p>

---

## 3. Voice, Language & Haptic Pipeline

- **Speech Capture & 3-Second Patience:** Opening the mic plays a soft chime, triggers 1 haptic pulse, and monitors audio energy. After speech starts, it waits for **3 seconds of silence** before finalizing so slow or hesitant speakers are not cut off; users can also tap to send immediately. Progressive snapshots stream preview text while speaking.
- **Speech Synthesis (`0.85x`):** Replies are generated locally by open-source **Piper VITS** neural models (Hindi Devanagari and Indian English) slowed to `0.85x` for elder comprehension, with Web Speech `speechSynthesis` as an offline fallback.
- **Haptics:** `1` pulse = mic open, `2` pulses = action confirmed, `3` pulses = error, noise retry, or SOS.
- **Extensible Language Design:** The current demo ships with **English**, **Hindi**, and **Hinglish** active end-to-end. A modular language registry separates voice models, NLU detectors, and localized response packs so regional languages (Kannada, Tamil, Marathi, Telugu) can be plugged in without architectural changes.

---

## 4. Core Voice Flows & Safety Handling

1. **Book Cab Home:** Reads mock GPS (`MG Road Metro`) and saved `Home` address (`Indiranagar`), prompts for `YES`/`NO` confirmation with the mic reopened, confirms booking (`KA-01-AB-1234 • 4 mins`), and logs a caretaker alert.
2. **Call by Relationship:** Resolves family roles (`beta` → `Rahul`, `beti` → `Priya`, `doctor` → `Dr. Sharma`) and initiates a call state with an `End Call` control.
3. **Lost / Emergency SOS:** Triggers immediately from voice or the `SOS` action without confirmation, captures GPS, notifies emergency contacts (`Location sent to Rahul & Priya`), and logs an urgent online/SMS-fallback alert.
4. **Memory Vault Recall:** Semantically matches personal facts (medicines, keys, visitors) and reads them aloud with a `Repeat` option. Missing facts are never invented—the app offers to call the primary caretaker instead.
5. **Everyday Action (Alarm):** Parses spoken times (e.g., `Shaam 6 baje` / `6 PM`) and sets a local device alarm.
6. **Failure & Offline Recovery:** Low-confidence/noisy speech shows `Didn't catch that` and reopens the mic; medium confidence asks a single `YES`/`NO` check; 1st unrecognized input offers 3 choices; 2nd consecutive failure offers a human fallback call to `Rahul`. Offline mode keeps Memory Vault recall and SMS-style SOS active while guiding failed cab requests to call `Rahul`.

---

## 5. API Endpoints & Deployment

- **`GET /api/health` (and `/health`):** Reports server readiness, active STT/TTS engines, active languages, and planned extensible languages.
- **`POST /api/stt`:** Accepts recorded audio (`WebM`, `WAV`, `Ogg`, `MP4`) and an optional language hint; runs Faster-Whisper (`small`, `int8`) with VAD and returns the transcript, detected language, and confidence score.
- **`POST /api/tts`:** Accepts text, target language, and playback speed (`0.85`); returns synthesized `audio/wav` audio or `503` if local models are unavailable so the client falls back cleanly.
- **Containerized Startup:** Packaged with Docker Compose on port `3000` with zero API keys or `.env` files required, downloading the open-source Whisper and Piper Hindi/English models automatically during image build.
