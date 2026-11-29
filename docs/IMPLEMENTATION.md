# SaathiVoice — High-Level Implementation Design

**SaathiVoice** is a voice-first companion designed for two Indian user groups: non-mobile-savvy elders (60+) and elders with Alzheimer's, dementia, or visual impairments. A family caretaker configures personal context once, and the elder operates everything eyes-free through speech, audio cues, and haptic feedback.

---

## 1. High-Level Architecture

The system runs a keyless local client–server stack in Docker on port `3000`, combining local **STT**, **LLM Tool Routing**, **TTS**, and **offline browser fallback**.

```mermaid
flowchart LR
    UI["Elder & Caretaker Web App"]
    Capture["Mic Capture & 3s Silence Detector (Web Speech Fallback)"]
    Server["Local Python Server (:3000)"]
    STT["Faster-Whisper STT (Auto English/Hindi)"]
    LLM["Qwen2.5-1.5B LLM Router (Rule Fallback Offline)"]
    Tools["Modular Tool Registry & Mock Providers"]
    TTS["Piper VITS TTS (0.85x Hindi & English)"]
    State["Flow State Machine & localStorage Cache"]

    UI --> Capture
    Capture -- "Audio" --> Server
    Server --> STT
    STT -- "Transcript + Language" --> LLM
    State -- "Places, Contacts, Memory Vault" --> LLM
    LLM -- "Tool Call" --> Tools
    Tools -- "Tool Result" --> State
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

## 3. Open-Weight LLM & Modular Tool Architecture

- **LangChain LCEL Intent & Tool Router:** Built with **LangChain** (`ChatPromptTemplate` → local open-weight **Qwen2.5-1.5B-Instruct** `Q4_K_M` GGUF → `JsonOutputParser` → Pydantic-validated `@tool` execution) grounded with Caretaker Hub context (`places`, `contacts`, `memoryVault`) to select one tool per utterance (`trigger_sos`, `book_cab`, `call_contact`, `recall_memory`, `memory_missing`, `set_alarm`, `unrecognized`).
- **Deterministic Safety Guardrails:** Emergency phrases bypass LLM latency via a deterministic SOS fast-path; unstored objects (e.g., car keys, wallet) are blocked from false memory matches; hesitant name fragments downgrade confidence to ask a single `YES`/`NO` confirmation.
- **Mock Tool Providers (Ready for Phase-2 Swap):** Each `@tool` delegates to an abstract provider interface (`LocationProvider`, `CabProvider`, `TelephonyProvider`, `SosDispatchProvider`, `AlarmProvider`, `MemoryVaultProvider`) with Phase-1 mock implementations, so Phase-2 production only swaps provider classes for real APIs (and can swap the LangChain model runnable in one line) without touching the UI.
- **Offline Fallback:** When offline or if the LLM is unavailable, intent classification seamlessly falls back to the client-side semantic rule matcher.

---

## 4. Voice, Language & Haptic Pipeline

- **Speech Capture & 3-Second Patience:** Opening the mic plays a soft chime, triggers 1 haptic pulse, and monitors audio energy. After speech starts, it waits for **3 seconds of silence** before finalizing so slow or hesitant speakers are not cut off; users can also tap to send immediately. Progressive snapshots stream preview text while speaking.
- **Speech Synthesis (`0.85x`):** Replies are generated locally by open-source **Piper VITS** neural models (Hindi Devanagari and Indian English) slowed to `0.85x` for elder comprehension, with Web Speech `speechSynthesis` as an offline fallback.
- **Haptics:** `1` pulse = mic open, `2` pulses = action confirmed, `3` pulses = error, noise retry, or SOS.
- **Extensible Language Design:** The current demo ships with **English**, **Hindi**, and **Hinglish** active end-to-end. A modular language registry separates voice models, NLU detectors, and localized response packs so regional languages (Kannada, Tamil, Marathi, Telugu) can be plugged in without architectural changes.

---

## 5. API Endpoints & Deployment

- **`GET /api/health` (and `/health`):** Reports readiness for STT (`faster-whisper-small`), TTS (`piper-hi`, `piper-en`), LLM (`qwen2.5-1.5b-instruct-q4_k_m`), registered tools, and active/planned languages.
- **`GET /api/tools`:** Lists all registered tool schemas and the active provider implementation bound to each capability.
- **`POST /api/agent/route`:** Accepts `{ utterance, lang, context }`, runs the open-weight LLM tool router + safety guardrails, executes the bound tool provider, and returns the resolved intent and tool output.
- **`POST /api/tools/cab/confirm`:** Executes the `CabProvider` ride-booking step once the user confirms `YES`.
- **`POST /api/stt`:** Accepts recorded audio (`WebM`, `WAV`, `Ogg`, `MP4`) and an optional language hint; runs Faster-Whisper (`small`, `int8`) with VAD and returns the transcript, detected language, and confidence score.
- **`POST /api/tts`:** Accepts text, target language, and playback speed (`0.85`); returns synthesized `audio/wav` audio or `503` if local models are unavailable so the client falls back cleanly.
- **Containerized Startup:** Packaged with Docker Compose on port `3000` with zero API keys or `.env` files required, downloading the open-source Whisper, Piper, and Qwen2.5-1.5B models automatically during image build.
