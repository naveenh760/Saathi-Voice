# SaathiVoice — Prototype to Production High-Level Design

This document outlines the architectural, AI, integration, security, and rollout steps required to evolve **SaathiVoice** from a single-device local prototype into a production companion for Indian elders and visually impaired users.

---

## 1. Prototype vs. Production Overview

| Capability | Current Prototype | Production Architecture |
| :--- | :--- | :--- |
| **Voice STT** | Local HTTP Faster-Whisper (`small` on CPU) with periodic previews | Streaming WebSocket ASR (**IndicWhisper / IndicConformer / SraVaani**) on GPU with server-side VAD |
| **Voice TTS** | Local Piper VITS (English & Hindi at `0.85x`) | Multi-language neural Indic TTS (**Indic Parler-TTS / VITS**) + cached common prompts |
| **Languages** | English, Hindi, Hinglish (extensible registry) | Full rollout of Kannada, Tamil, Marathi, Telugu, Bengali, Malayalam, Gujarati |
| **Intent & Memory** | Local **Qwen2.5-1.5B-Instruct** tool router + offline client rule fallback over `localStorage` | Scaled/fine-tuned LLM tool routing grounded on cloud Caretaker Vault + deterministic SOS safety path |
| **Real-World Actions** | Abstract tool provider interfaces backed by Phase-1 mock providers (mock GPS, cab, telephony, SMS SOS, local alarm) | Drop-in production providers (live GPS + ONDC/Uber/Ola APIs, native `tel:`/SIP calling, multi-channel SMS/WhatsApp/push SOS, OS alarms) |
| **Data & Auth** | Single-device `localStorage` + static PIN `1234` | Cloud DB (PostgreSQL) synced offline-first to IndexedDB; separate Caretaker & Elder apps with hashed auth |

---

## 2. Target Production Architecture

```mermaid
flowchart TB
    ElderApp["Elder Mobile App (Android/iOS Capacitor + Offline Cache)"]
    CaretakerApp["Caretaker Companion App (Remote Setup & Alerts)"]
    Gateway["API & WebSocket Gateway (HTTPS / TLS)"]
    VoiceCluster["Streaming Voice Cluster (Indic ASR + Cached Indic TTS)"]
    NLUService["Constrained NLU & Safety Guardrails"]
    CoreAPI["Core Services (Vault Sync, Ride Dispatch, SOS Fan-Out)"]
    External["External Providers (ONDC/Uber/Ola, SMS/WhatsApp, Telephony)"]
    DB["Encrypted PostgreSQL + Redis Audio Cache"]

    ElderApp <-- "Streaming Audio / Replies" --> Gateway
    Gateway --> VoiceCluster
    VoiceCluster --> NLUService
    NLUService --> CoreAPI
    CaretakerApp <-- "Remote Updates & Live Alerts" --> Gateway
    CoreAPI --> DB
    CoreAPI --> External
```

---

## 3. Core Production Upgrades

### A. Real-World Integrations (Replacing Mocks)
- **Live Geolocation & Cab Dispatch:** Replace mock coordinates with continuous high-accuracy GPS and reverse geocoding. Integrate **ONDC Mobility (Namma Yatri)**, **Uber**, or **Ola** APIs so confirmed bookings dispatch real rides and share live tracking links with the primary emergency contact.
- **Hands-Free Calling & Multi-Channel SOS:** Trigger native OS dialing with automatic speakerphone on mobile, and route SOS alerts simultaneously through **DLT-registered SMS**, **WhatsApp Business API**, and **high-priority push notifications** (falling back to native offline `sms:` when cellular data is unavailable).
- **Persistent OS Alarms & Medication Tracking:** Move from browser timers to native **Android `AlarmManager` / iOS Local Notifications** so reminders fire reliably even when the screen is locked, with caretaker escalation if a medicine reminder is missed.

### B. Voice AI Scaling & Regional Languages
- **Streaming Low-Latency ASR:** Move from HTTP audio uploads to persistent WebSockets targeting **< 500ms** response times, fine-tuned on elder speech cadence, background street/TV noise, and regional accents.
- **Activating New Languages:** Populate the existing extensible language registry with regional TTS voices (Kannada, Tamil, Marathi, Telugu) and native-script response packs.
- **Cost & Availability Resilience:** Pre-synthesize static prompts and Caretaker Memory Vault answers into an edge/device cache so routine replies play instantaneously at zero ongoing TTS cost and continue working offline.

### C. Safety Guardrails & Zero-Hallucination NLU
- **Deterministic SOS Override:** Keep emergency keyword detection and the physical/UI SOS trigger entirely deterministic and local so SOS dispatch never depends on LLM availability or internet connectivity.
- **Grounded Memory Recall:** When upgrading NLU to an LLM function-calling router, restrict answers strictly to verified Caretaker Vault records; low-confidence matches must still refuse to guess and offer a call to the caretaker.

### D. Remote Caretaker Sync, Privacy & Packaging
- **Two-Device Sync:** Decouple Caretaker Hub onto the family member's phone, syncing updates (medicines, places, visitors) over HTTPS to an offline-first IndexedDB store on the elder's device.
- **Security & DPDP Compliance:** Enforce TLS everywhere (required for mic/GPS permissions), replace the demo PIN with per-family hashed credentials and OTP onboarding, process raw elder audio ephemerally in memory without persistent voice storage, and encrypt activity logs at rest.
- **Mobile Packaging & Field Testing:** Wrap the mobile web app in **Capacitor** for Play Store/App Store distribution (enabling hardware-button SOS and kiosk mode), followed by closed usability trials with 60+ elders, dementia caregivers, and visually impaired users before phased regional launch.
