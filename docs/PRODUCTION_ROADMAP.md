# SaathiVoice — Prototype to Production Guide

This guide outlines the engineering, AI, security, and operational steps required to evolve **SaathiVoice** from a local Docker hackathon prototype into a production-ready companion for Indian elders, dementia patients, and visually impaired users.

---

## 1. Current Prototype vs. Production Gap Matrix

| Area | Current Prototype | Production Target |
| :--- | :--- | :--- |
| **Voice STT** | HTTP `POST /api/stt` with `faster-whisper` `small` on CPU + 1.6s polling snapshots | Streaming WebSocket ASR (**AI4Bharat IndicWhisper / IndicConformer / SraVaani**) on GPU/TensorRT with server-side Silero VAD |
| **Voice TTS** | Piper `hi_IN` & `en_US` (`0.85x`) | Multi-speaker neural Indic TTS (**AI4Bharat Indic Parler-TTS** or **Piper/VITS** per language) with audio caching |
| **Language Scope** | Active: English, Hindi, Hinglish (extensible registry) | Full rollout of Kannada, Tamil, Marathi, Telugu, Bengali, Malayalam, Gujarati |
| **NLU & Memory** | Rule/token classifier (`js/nlu.js`) | Constrained LLM intent + slot extraction grounded strictly on Caretaker Vault with deterministic safety guardrails |
| **Actions (Cab/Call/SOS)** | Simulated cab (`KA-01-AB-1234`), mock GPS (`MG Road Metro`), in-app call screen | Real GPS + Uber/Ola/ONDC Namma Yatri API, native `tel:` / Twilio/Exotel bridge, multi-channel SMS/WhatsApp/push SOS |
| **Data & Auth** | Browser `localStorage` + static PIN `1234` | Encrypted cloud DB (PostgreSQL + RLS) synced offline-first via IndexedDB; per-family hashed PIN + Caretaker OTP/OAuth |
| **Runtime** | Desktop/mobile browser tab (`http://localhost:3000`) | HTTPS PWA + native **Android/iOS (Capacitor)** wrapper for background alarms, direct calling, and hardware SOS |

---

## 2. Real-World Integrations (Replacing Mocks)

### A. Live Geolocation & Ride Hailing
- **Location:** Replace `MOCK_GPS` in [js/app.js](../js/app.js) with `navigator.geolocation.watchPosition()` (high-accuracy mode) + Google Maps / MapmyIndia / OpenStreetMap Nominatim reverse geocoding so the elder hears their actual street/landmark.
- **Cab Booking:** Integrate **ONDC Mobility (Namma Yatri / Beckn protocol)**, **Uber Ride Request API**, or **Ola Partner API** through a backend service (`/api/rides/book`). Include a real-time trip-tracking link sent automatically via WhatsApp/SMS to the primary emergency contact.
- **Resilience:** Maintain an offline/low-bandwidth fallback that calls the family caretaker or dispatches a pre-formatted SMS with the last known GPS coordinates.

### B. Phone Calls & Emergency SOS Dispatch
- **Calling:** Inside a native Capacitor/Android app, trigger direct hands-free calling (`tel:` / Android `ACTION_CALL` with `CALL_PHONE` permission) and auto-enable speakerphone for elders with motor/vision impairments.
- **SOS Alerting:** Wire `/api/sos` to fan out across **multiple redundant channels** simultaneously:
  1. **SMS Gateway** (MSG91 / Twilio / AWS SNS with India DLT-registered emergency templates)
  2. **WhatsApp Business API** (interactive location pin + caretaker acknowledge button)
  3. **Push Notification** (FCM / APNs high-priority critical alert to the Caretaker companion app)
  4. **Native Offline Fallback:** `sms:<numbers>?body=...` intent when cellular data is down.

### C. Persistent Alarms & Medication Reminders
- Browser `setInterval` in `startAlarmTicker()` only fires while the tab is open.
- In production, schedule alarms via **Android `AlarmManager` / iOS `UNUserNotificationCenter`** (through Capacitor Local Notifications) plus server-triggered Caretaker missed-dose alerts if the elder does not acknowledge a medicine reminder within 15 minutes.

---

## 3. Scaling Voice AI (Latency, Accents & Regional Languages)

### A. Streaming ASR + Noise Robustness
- **WebSocket Streaming:** Replace 1.6s HTTP chunk polling with bidirectional WebSockets (`wss://.../ws/stt`) running **Silero VAD** + streaming **IndicConformer** or **Faster-Whisper `medium` / `large-v3-turbo`** on L4/A10G GPUs. Target **< 500ms** end-of-speech to intent latency.
- **Acoustic Tuning:** Enable browser/native echo cancellation, noise suppression (`noiseSuppression: true`, `echoCancellation: true`), and train/evaluate against Indian street noise, ceiling fans, and TV background audio.
- **Regional Fine-Tuning:** Use **AI4Bharat IndicWhisper** and **IISc SraVaani** checkpoints for higher accuracy on 60+ elder voices, slowed cadence, slurred speech, and regional code-mixing.

### B. Plugging In Additional Languages
Use the existing modular extension points already built into SaathiVoice:
1. **Model Weights ([setup_models.py](../setup_models.py)):** Add regional TTS models (e.g., AI4Bharat VITS / Indic Parler-TTS checkpoints for `kn`, `ta`, `mr`, `te`).
2. **Inference Adapter ([voice_engine.py](../voice_engine.py)):** Register each language under `LANGUAGE_REGISTRY` with its acoustic adapter and number-to-word normalizer.
3. **UI & Spoken Copy ([js/i18n.js](../js/i18n.js)):** Add native-script entries to `LANGUAGE_PACKS` and move the language from `LANGUAGE_CATALOG.extensible` to `LANGUAGE_CATALOG.active`.
4. **Intent Matching ([js/nlu.js](../js/nlu.js)):** Add regional tokenizers/synonyms or route through the multilingual NLU service.

### C. Cost & Availability Risk Mitigation (Build for Bharat)
- **Tiered Inference:** Run lightweight VAD, wake/chime audio, and cached common responses (`"Haan"`, `"Nahi"`, `"Calling Rahul"`) locally/on-CPU, and only invoke GPU/cloud inference for open-ended queries.
- **Audio Caching:** Pre-synthesize static prompts (welcome, noise retry, confirmation checks, and Caretaker Memory Vault answers when saved) in Redis/S3/IndexedDB so recurring responses play in **< 50ms** with **zero ongoing TTS compute cost** and work 100% offline.

---

## 4. Constrained LLM NLU & Safety Guardrails

To handle arbitrary phrasing beyond keyword rules while keeping elder safety absolute:
- **Structured Function Calling:** Pass Caretaker Hub context (`places`, `contacts`, `memoryVault` titles) to a low-latency model (e.g., Gemini Flash / Qwen 2.5 7B) constrained to JSON tool schemas (`book_cab`, `call_contact`, `recall_memory`, `set_alarm`, `trigger_sos`, `clarify`).
- **Deterministic Overrides:**
  - **SOS Fast-Path:** Keep keyword/acoustic SOS detection (`"help"`, `"bachao"`, `"rasta bhool"`, SOS button) deterministic and local so emergency dispatch **never** waits on an LLM or internet connection.
  - **Zero-Hallucination Memory Rule:** Enforce strict grounding—if a Memory Vault lookup score/similarity is below threshold, return `MEMORY_MISSING` and offer to call the primary caretaker. Never allow generative completion for medicine dosages or schedules.

---

## 5. Multi-Tenant Backend, Sync & Security

### A. Caretaker ↔ Elder Remote Sync
Currently, Caretaker Hub edits `localStorage` on the same device. In production:
- **Two Companion Roles:** Caretaker installs the **SaathiVoice Caretaker** app/web portal on *their* phone; Elder uses the locked **SaathiVoice Elder** app on *their* phone.
- **Backend Stack:** FastAPI / Go API + **PostgreSQL** (with Row-Level Security per family) + WebSockets/Push sync to update the elder device's **IndexedDB** offline cache automatically whenever the caretaker adds a new medicine or appointment.

### B. Security, Privacy & DPDP Compliance (India)
- **HTTPS Mandatory:** Browsers restrict `navigator.mediaDevices.getUserMedia` and `navigator.geolocation` on non-localhost origins unless served over **HTTPS** (TLS via Cloudflare/Caddy/Nginx).
- **Authentication:** Replace the static `1234` PIN with per-family salted Argon2/bcrypt PIN hashes, biometric lock for caretakers, and OTP verification during onboarding.
- **Voice Data Privacy (DPDP Act 2023):**
  - Process audio ephemerally in memory—**never persist raw elder voice recordings** unless explicit opt-in consent is granted.
  - Store only redacted/structured activity logs (e.g., `"Cab requested → Home"`), encrypted at rest with KMS, with one-tap family data deletion.

---

## 6. Mobile Packaging, Testing & Rollout Plan

1. **Native Wrapper (Capacitor / React Native Shell):**
   - Package the existing mobile-first web app in **Capacitor** for Android (Play Store) to unlock hardware volume-button SOS, direct `CALL_PHONE`, reliable `AlarmManager`, and kiosk/launcher mode for dementia care.
2. **Automated & Field Verification:**
   - **Unit/Integration CI:** Automated NLU test suite across 200+ code-mixed elder utterances, API latency tests (`/api/stt`, `/api/tts`), and Playwright mobile-viewport E2E tests.
   - **Clinical & Elder Usability Trials:** Partner with senior living communities and NGOs (e.g., HelpAge India, ARDSI dementia chapters, blind associations) to test real-world comprehension at `0.8x–0.9x` TTS speed, 3-second vs. 4-second pause tolerance, and false-trigger rates in noisy homes.
3. **Phased Launch Roadmap:**
   - **Phase 1 (Closed Beta — 50 Families):** English + Hindi in Bengaluru/Delhi NCR via Android APK + WhatsApp Caretaker alerts.
   - **Phase 2 (Regional Expansion):** Enable Kannada (`kn`), Tamil (`ta`), Marathi (`mr`), and Telugu (`te`) packs with cached audio & ONDC cab integration.
   - **Phase 3 (Public Launch):** Freemium model (free core SOS, calling, and Memory Vault; low-cost monthly family plan for unlimited cloud sync, remote caretaker dashboard, and live ride/medication monitoring).
