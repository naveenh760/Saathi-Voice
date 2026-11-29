# SaathiVoice — High-Level Implementation Design

**SaathiVoice** is a voice-first companion designed for two Indian user groups: non-mobile-savvy elders (60+) and elders with Alzheimer's, dementia, or visual impairments. A family caretaker configures personal context once, and the elder operates everything eyes-free through speech, audio cues, and haptic feedback.

---

## 1. High-Level System Overview

The system runs a keyless local client–server stack in Docker on port `3000`, combining local **Speech-to-Text**, **AI Tool Orchestration**, **Text-to-Speech**, and **offline browser fallback**.

```mermaid
flowchart LR
    UI["Elder & Caretaker Web App"]
    Capture["Mic Capture & 3s Silence Detector (Web Speech Fallback)"]
    Server["Local Python Server (:3000)"]
    STT["Faster-Whisper STT (Auto English/Hindi)"]
    AI["AI Orchestration Layer (LangChain + Qwen2.5-1.5B)"]
    Tools["Tool Registry & Providers (Mocks + Vault + Clock)"]
    TTS["Piper VITS TTS (0.85x English & Hindi)"]
    State["Flow State & Offline Cache"]

    UI --> Capture
    Capture -- "Audio" --> Server
    Server --> STT
    STT -- "Transcript + Language" --> AI
    State -- "Places, Contacts, Memory Vault" --> AI
    AI -- "Selected Tool" --> Tools
    Tools -- "Result" --> State
    State -- "Spoken Reply" --> Server
    Server --> TTS
    TTS -- "Audio Reply" --> UI
```

---

## 2. Sample Screens & User Modes

### Elder Mode (Default)
- **Voice-First Interaction:** Zero navigation menus or typing required. Defaults to **English**, with automatic Hindi support when Hindi is spoken. Users tap to speak (`Tap & Speak` → `Listening...` → `Thinking...` → `Speaking...`), see a live confirmation of what was heard, and can trigger an immediate `SOS` alert without confirmation.
- **Caretaker Lock:** Switching to Caretaker Hub requires a **3-second press-and-hold** on the `Caretaker` lock control followed by PIN `1234`.

| Elder Home (`Tap & Speak`) | Live Transcript & Cab Confirmation | Instant Emergency SOS | Memory Vault Recall |
| :---: | :---: | :---: | :---: |
| ![Elder Mode Home](images/01-elder-home.png) | ![Cab Confirmation](images/02-cab-confirm.png) | ![Emergency SOS](images/03-sos-alert.png) | ![Memory Vault Recall](images/04-memory-recall.png) |

### Caretaker Hub & Demo Controls
- **Caretaker Hub:** Provides editable setup for saved places, contacts (with relationship aliases and emergency flags), Memory Vault facts, active alarms/rides, and a real-time Activity Log.
- **Demo Controls:** Available in a collapsible desktop panel and inside Caretaker Hub to simulate English, Hindi, and Hinglish flows plus `Noisy Input` and `Offline Mode` toggles.

<p align="center">
  <img src="images/05-caretaker-hub.png" alt="Caretaker Hub Setup" width="320" />
</p>

---

## 3. AI Architecture & Tool Orchestration

SaathiVoice uses a **LangChain**-orchestrated, open-weight local LLM (**Qwen2.5-1.5B-Instruct**) paired with deterministic safety guardrails and a modular tool-provider layer.

### High-Level Orchestration Flow

```mermaid
flowchart TD
    Input["Transcribed User Utterance + Caretaker Context"]
    NoiseGate["1. Noise & Confidence Gate"]
    FastSOS["2. Deterministic SOS Fast-Path"]
    Pending["3. Pending Confirmation Check (YES/NO or 3-Choice)"]
    LLM["4. LangChain + Qwen2.5-1.5B Tool Selection"]
    Guard["5. Post-LLM Safety Guardrails (Hesitation & Unstored Object Check)"]
    Exec["6. Tool Execution via Provider Abstraction"]
    Offline["Offline Rule-Based Fallback"]

    Input --> NoiseGate
    NoiseGate -- "Valid Speech" --> FastSOS
    FastSOS -- "Not Emergency" --> Pending
    Pending -- "New Request (Online)" --> LLM
    Pending -- "New Request (Offline)" --> Offline
    LLM --> Guard
    Guard --> Exec
    Offline --> Exec
```

1. **Pre-Routing Safety & Context Gates:** Before invoking the LLM, the system checks audio confidence (handling noisy audio gently), evaluates a deterministic SOS fast-path so emergency phrases never wait on model inference, and resolves any active multi-turn prompt (`YES`/`NO` confirmation or 3-choice disambiguation).
2. **Context-Grounded LLM Tool Selection:** For new online requests, the LangChain pipeline feeds the user's utterance alongside live Caretaker Hub context (saved places, contacts with family roles, and Memory Vault entries) and all tool descriptions to the warmed local **Qwen2.5-1.5B-Instruct** model. The model selects a single tool, extracts structured arguments, and assigns a confidence level (`high`, `medium`, or `low`).
3. **Post-LLM Guardrails:** Deterministic checks verify that queries about unstored personal items (such as car keys or wallets) are never falsely matched to saved Memory Vault entries, and hesitant single-name fragments are downgraded to `medium` confidence so the app asks a clarifying `YES`/`NO` question.
4. **Provider Abstraction & Execution:** Each tool executes through an interchangeable provider interface—using Phase-1 mock providers for real-world actions (GPS, cabs, calling, SMS SOS, alarms) and live local providers for Memory Vault, IST date/time, and general Q&A. In Phase 2, mock providers can be replaced with real service APIs without changing the AI router or frontend.
5. **Offline Fallback:** When offline or if the local LLM is unavailable, orchestration falls back automatically to the client-side semantic rule matcher.

### Registered Tools

| Tool Name | Purpose | Backing Provider |
| :--- | :--- | :--- |
| `trigger_sos` | Immediately dispatches an emergency alert with current location to emergency contacts. | Mock GPS + Mock SOS Dispatch |
| `book_cab` | Reads current location and prepares a ride quote to a saved destination (confirmed separately via `YES`/`NO`). | Mock GPS + Mock Cab |
| `call_contact` | Resolves a contact by name or relationship role (`Son`, `Daughter`, `Doctor`) and places a call or asks confirmation if hesitant. | Mock Telephony |
| `recall_memory` | Retrieves a verified personal fact from the Caretaker Memory Vault by matching entry ID. | Caretaker Vault |
| `memory_missing` | Handles questions about private/personal items not saved in the Memory Vault without guessing, offering to call the caretaker. | Caretaker Vault |
| `set_alarm` | Parses a spoken time and schedules a local reminder alarm. | Mock Alarm |
| `get_current_datetime` | Answers real-time date, day of week, and IST time questions (e.g., *"What is today's date?"*). | System Clock (`Asia/Kolkata`) |
| `answer_general_question` | Answers general knowledge, math, or everyday questions concisely in 1–2 sentences. | Local LLM Q&A |
| `unrecognized` | Handles unclear or unrecognized speech by triggering 3-choice recovery and 2-failure human fallback. | None |

---

## 4. Voice, Language & Haptic Pipeline

- **Speech Capture & 3-Second Patience:** Opening the mic plays a soft chime, triggers 1 haptic pulse, and monitors audio energy. After speech starts, it waits for **3 seconds of silence** before finalizing so slow or hesitant speakers are not cut off; users can also tap to send immediately. Progressive snapshots stream preview text while speaking.
- **Speech Synthesis (`0.85x`):** Replies are generated locally by open-source **Piper VITS** neural models (Indian English and Hindi) slowed to `0.85x` for elder comprehension, with Web Speech as an offline fallback.
- **Haptics:** `1` pulse = mic open, `2` pulses = action confirmed, `3` pulses = error, noise retry, or SOS.
- **Extensible Language Design:** Defaults to **English**, with **Hindi** and **Hinglish** supported end-to-end. A modular language registry separates voice models, detectors, and localized response packs so regional languages (Kannada, Tamil, Marathi, Telugu) can be plugged in without architectural changes.

---

## 5. API Endpoints & Deployment

- **`GET /api/health` (and `/health`):** Reports readiness for STT, TTS, and LLM engines, registered tools, and active/planned languages.
- **`GET /api/tools`:** Lists all 9 registered tool definitions and their bound providers.
- **`POST /api/agent/route`:** Accepts the spoken utterance, language, and Caretaker context; runs the AI orchestration pipeline and returns the resolved intent and tool result.
- **`POST /api/tools/cab/confirm`:** Executes the cab-booking provider step once the user confirms `YES`.
- **`POST /api/stt`:** Accepts recorded audio (`WebM`, `WAV`, `Ogg`, `MP4`) and an optional language hint; runs Faster-Whisper (`small`, `int8`) with VAD and returns the transcript, detected language, and confidence score.
- **`POST /api/tts`:** Accepts text, target language, and playback speed (`0.85`); returns synthesized `WAV` audio or `503` if local models are unavailable so the client falls back cleanly.
- **Containerized Startup:** Packaged with Docker Compose on port `3000` (`Asia/Kolkata` timezone) with zero API keys or `.env` files required, downloading the open-source Whisper, Piper, and Qwen2.5-1.5B models automatically during image build.
