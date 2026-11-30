import { apiUrl } from "./api.js";
import { TTS_LANG_MAP, normalizeLang } from "./i18n.js";

let audioCtx = null;
let activeAudioEl = null;
let activeAudioUrl = null;

export const engineCapabilities = {
  stt_ready: false,
  stt_engine: "browser-web-speech",
  tts_ready: false,
  tts_languages: [],
  tts_engines: [],
  llm_ready: false,
  llm_engine: "rule-fallback",
  local_stt_ready: false,
  local_tts_ready: false,
  local_llm_ready: false,
  local_models_ready: false,
  local_download: { status: "not_downloaded", step: "", progress: 0, error: "" },
  cloud_ready: false,
  cloud_stt_engine: null,
  cloud_tts_engine: null,
  cloud_llm_engine: null,
  warmed: false,
  tools_registered: [],
  active_languages: ["en", "hi", "hinglish"],
  planned_languages: [],
};

export async function refreshEngineCapabilities() {
  try {
    const res = await fetch(apiUrl("/api/health"), { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      engineCapabilities.stt_ready = Boolean(data.stt_ready);
      engineCapabilities.stt_engine = data.stt_engine || "browser-web-speech";
      engineCapabilities.tts_ready = Boolean(data.tts_ready);
      engineCapabilities.tts_languages = Array.isArray(data.tts_languages) ? data.tts_languages : [];
      engineCapabilities.tts_engines = Array.isArray(data.tts_engines) ? data.tts_engines : [];
      engineCapabilities.llm_ready = Boolean(data.llm_ready);
      engineCapabilities.llm_engine = data.llm_engine || "rule-fallback";
      engineCapabilities.local_stt_ready = Boolean(data.local_stt_ready);
      engineCapabilities.local_tts_ready = Boolean(data.local_tts_ready);
      engineCapabilities.local_llm_ready = Boolean(data.local_llm_ready);
      engineCapabilities.local_models_ready = Boolean(data.local_models_ready);
      engineCapabilities.local_download = data.local_download || { status: "not_downloaded", step: "", progress: 0, error: "" };
      engineCapabilities.cloud_ready = Boolean(data.cloud_ready);
      engineCapabilities.cloud_stt_engine = data.cloud_stt_engine || null;
      engineCapabilities.cloud_tts_engine = data.cloud_tts_engine || null;
      engineCapabilities.cloud_llm_engine = data.cloud_llm_engine || null;
      engineCapabilities.warmed = Boolean(data.warmed);
      engineCapabilities.tools_registered = Array.isArray(data.tools_registered) ? data.tools_registered : [];
      engineCapabilities.active_languages = Array.isArray(data.active_languages)
        ? data.active_languages
        : ["en", "hi", "hinglish"];
      engineCapabilities.planned_languages = Array.isArray(data.planned_languages) ? data.planned_languages : [];
    }
  } catch {
    // Offline or static file mode: keep browser fallback
  }
  return engineCapabilities;
}

function getAudioContext() {
  if (!audioCtx && typeof window !== "undefined") {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playChime(kind = "mic") {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs =
      kind === "alarm"
        ? [880, 660, 880]
        : kind === "confirm"
        ? [523.25, 659.25]
        : kind === "thinking"
        ? [523.25]
        : [440, 587.33];

    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(kind === "thinking" ? 0.08 : 0.12, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.24);
    });
  } catch {
    // Ignore audio context errors
  }
}

export function triggerVibration(pulses, onVisualPulse) {
  const patterns = {
    1: [120],
    2: [110, 80, 110],
    3: [120, 75, 120, 75, 120],
  };
  const pattern = patterns[pulses] || [100];

  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore if blocked
    }
  }
  if (typeof onVisualPulse === "function") {
    onVisualPulse(pulses);
  }
}

export function stopSpeaking() {
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
    } catch {
      // Ignore
    }
    activeAudioEl = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // Ignore
  }
}

/**
 * Speak text using local open-source Indic neural TTS (/api/tts: Piper + AI4Bharat VITS Rasa-13)
 * at 0.85x speed, falling back cleanly to browser speechSynthesis when offline or unavailable.
 */
export async function speakText(text, langInput = "hi", { offline = false, aiMode = "cloud" } = {}) {
  const clean = (text || "").trim();
  if (!clean) return;

  const norm = normalizeLang(langInput);
  stopSpeaking();

  const canUseServerTts =
    !offline &&
    ((aiMode === "cloud" && engineCapabilities.cloud_ready) ||
      (aiMode === "local" && engineCapabilities.local_tts_ready));

  if (canUseServerTts) {
    try {
      const controller = new AbortController();
      const fetchTimer = setTimeout(() => controller.abort(), 15000);
      // 0.94x preserves warm natural cadence for English high-quality VITS while keeping Hindi slightly unhurried (0.88x)
      const ttsSpeed = norm === "en" ? 0.94 : 0.88;
      const res = await fetch(apiUrl("/api/tts"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clean, lang: norm, speed: ttsSpeed, mode: aiMode }),
        signal: controller.signal,
      });
      clearTimeout(fetchTimer);

      if (res.ok) {
        const blob = await res.blob();
        await playAudioBlob(blob);
        return;
      }
    } catch {
      // Fall through to browser TTS fallback
    }
  }

  await speakViaBrowserTts(clean, norm);
}

function playAudioBlob(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    activeAudioEl = audio;
    activeAudioUrl = url;

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(safety);
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
      }
      if (activeAudioEl === audio) {
        activeAudioEl = null;
      }
      resolve();
    };

    const safety = setTimeout(finish, 22000);
    audio.onended = finish;
    audio.onerror = finish;
    audio.play().catch(finish);
  });
}

function speakViaBrowserTts(clean, norm) {
  return new Promise((resolve) => {
    const fallbackMs = Math.min(9000, Math.max(1800, clean.length * 65));
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(safetyTimer);
      resolve();
    };
    const safetyTimer = setTimeout(finish, fallbackMs);

    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean);
      const targetLocale = TTS_LANG_MAP[norm] || "en-IN";
      const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
      const exactVoice = voices.find((v) => v.lang && v.lang.toLowerCase() === targetLocale.toLowerCase());
      const indianEnglishVoice = voices.find((v) => v.lang && v.lang.toLowerCase() === "en-in");

      if (exactVoice) {
        utterance.voice = exactVoice;
      } else if (indianEnglishVoice) {
        utterance.voice = indianEnglishVoice;
      }

      utterance.lang = exactVoice ? targetLocale : indianEnglishVoice ? "en-IN" : targetLocale;
      utterance.rate = norm === "en" ? 0.94 : 0.88;
      utterance.pitch = 1.0;
      utterance.onend = finish;
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
    } catch {
      finish();
    }
  });
}

/**
 * Dual-mode VoiceRecognizer:
 * 1) Local open-source Faster-Whisper (/api/stt) via MediaRecorder + 3-second RMS silence detector
 * 2) Browser Web Speech API fallback (offline / unsupported MediaRecorder)
 */
export class VoiceRecognizer {
  constructor() {
    this.recognition = null;
    this.mediaRecorder = null;
    this.stream = null;
    this.silenceTimer = null;
    this.initialTimer = null;
    this.rmsInterval = null;
    this.recAudioCtx = null;
    this.active = false;
    this.sttController = null;
    this._finishCallback = null;
  }

  isBrowserSpeechSupported() {
    return typeof window !== "undefined" && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  /**
   * Immediately finish current speech capture and transcribe what was heard so far.
   */
  finishNow() {
    if (typeof this._finishCallback === "function") {
      this._finishCallback();
      return true;
    }
    return false;
  }

  stop() {
    this.active = false;
    this._finishCallback = null;
    clearTimeout(this.silenceTimer);
    clearTimeout(this.initialTimer);
    clearInterval(this.rmsInterval);
    if (this.sttController) {
      try {
        this.sttController.abort();
      } catch {
        // Ignore
      }
      this.sttController = null;
    }

    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      try {
        this.mediaRecorder.onstop = null;
        this.mediaRecorder.stop();
      } catch {
        // Ignore
      }
    }
    this.mediaRecorder = null;

    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }

    if (this.recAudioCtx) {
      this.recAudioCtx.close().catch(() => {});
      this.recAudioCtx = null;
    }

    if (this.recognition) {
      try {
        this.recognition.onresult = null;
        this.recognition.onerror = null;
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // Ignore
      }
      this.recognition = null;
    }
  }

  async listen({ lang = "hi-IN", offline = false, aiMode = "cloud", keyterms = [], onInterim, onTranscribing, onResult, onError }) {
    this.stop();

    const canUseServerStt =
      !offline &&
      ((aiMode === "cloud" && engineCapabilities.cloud_ready) ||
        (aiMode === "local" && engineCapabilities.local_stt_ready)) &&
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined";

    if (canUseServerStt) {
      const started = await this._listenViaWhisper({ lang, aiMode, keyterms, onInterim, onTranscribing, onResult, onError });
      if (started) return;
    }

    this._listenViaBrowserSpeech({ lang, onInterim, onResult, onError });
  }

  async _listenViaWhisper({ lang, aiMode = "local", keyterms = [], onInterim, onTranscribing, onResult, onError }) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.stream = stream;
      this.active = true;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      this.mediaRecorder = recorder;
      const chunks = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      // RMS silence detection (2s pause tolerance, 12s max recording cap) with single final STT request
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      this.recAudioCtx = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.fftSize);

      let heardSpeech = false;
      let speechStartTs = 0;
      let lastSpeechTs = performance.now();
      const startTs = performance.now();

      const finishRecording = () => {
        if (!this.active) return;
        this._finishCallback = null;
        clearInterval(this.rmsInterval);
        clearTimeout(this.initialTimer);
        if (recorder.state !== "inactive") {
          recorder.stop();
        }
      };
      this._finishCallback = finishRecording;

      this.rmsInterval = setInterval(() => {
        if (!this.active) return;
        analyser.getByteTimeDomainData(dataArray);
        let sumSq = 0;
        for (let i = 0; i < dataArray.length; i += 1) {
          const v = (dataArray[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / dataArray.length);
        const levelPct = Math.min(100, Math.max(8, Math.round(rms * 900)));
        const now = performance.now();

        const isHindiExplicit = typeof lang === "string" && lang.toLowerCase().startsWith("hi");
        if (rms > 0.018) {
          if (!heardSpeech) {
            speechStartTs = now;
          }
          heardSpeech = true;
          lastSpeechTs = now;
          if (typeof onInterim === "function") {
            onInterim({
              text: isHindiExplicit
                ? "सुन रहा हूँ... बोलिए (पूरा होने पर रुकें या स्क्रीन छुएँ)"
                : "Hearing you... keep speaking (pause 2s or tap to send)",
              level: levelPct,
              heardSpeech: true,
            });
          }
          if (now - speechStartTs >= 12000) {
            finishRecording();
          }
        } else {
          if (typeof onInterim === "function") {
            onInterim({
              text: heardSpeech
                ? (isHindiExplicit ? "सुन रहा हूँ... (भेजने के लिए रुकें या टैप करें)" : "Hearing you... (pause 2s or tap to send)")
                : (isHindiExplicit ? "माइक चालू है — आराम से बोलिए..." : "Mic is open — speak slowly..."),
              level: levelPct,
              heardSpeech,
            });
          }
          if (heardSpeech && (now - lastSpeechTs >= 2000 || now - speechStartTs >= 12000)) {
            finishRecording();
          } else if (!heardSpeech && now - startTs >= 6500) {
            finishRecording();
          }
        }
      }, 120);

      recorder.onstop = async () => {
        const activeBefore = this.active;
        this.stop();
        if (!activeBefore) return;

        if (!heardSpeech || chunks.length === 0) {
          onError("no-speech");
          return;
        }

        if (typeof onTranscribing === "function") {
          onTranscribing({ previewText: "" });
        }

        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        const sttCtrl = new AbortController();
        this.sttController = sttCtrl;
        try {
          const headers = {
            "Content-Type": blob.type || "audio/webm",
            "X-Lang-Hint": !lang || lang === "auto" ? "auto" : lang,
            "X-AI-Mode": aiMode || "local",
          };
          if (Array.isArray(keyterms) && keyterms.length) {
            headers["X-Keyterms"] = keyterms.slice(0, 30).join(", ");
          }
          const res = await fetch(apiUrl("/api/stt"), {
            method: "POST",
            headers,
            body: blob,
            signal: sttCtrl.signal,
          });
          if (this.sttController !== sttCtrl && sttCtrl.signal.aborted) {
            return;
          }
          if (this.sttController === sttCtrl) {
            this.sttController = null;
          }
          if (!res.ok) {
            onError("audio-capture");
            return;
          }
          const json = await res.json();
          if (sttCtrl.signal.aborted) return;
          if (!json.transcript) {
            onError("no-speech");
            return;
          }
          onResult({
            transcript: json.transcript,
            confidence: json.confidence ?? 0.9,
            detectedLang: json.language || null,
          });
        } catch (err) {
          if (err?.name === "AbortError" || sttCtrl.signal.aborted) {
            return;
          }
          onError("audio-capture");
        }
      };

      recorder.start(250);
      return true;
    } catch {
      this.stop();
      return false;
    }
  }

  _listenViaBrowserSpeech({ lang, onInterim, onResult, onError }) {
    if (!this.isBrowserSpeechSupported()) {
      this.active = true;
      this.initialTimer = setTimeout(() => {
        if (!this.active) return;
        this.active = false;
        onError("not-supported");
      }, 1200);
      return;
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SpeechRec();
    this.recognition = rec;
    this.active = true;

    rec.lang = !lang || lang === "auto" ? "en-IN" : lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let finalTranscript = "";
    let latestTranscript = "";
    let bestConfidence = 0.85;
    let resolved = false;

      const finalize = () => {
        if (resolved) return;
        resolved = true;
        this._finishCallback = null;
        const text = (finalTranscript || latestTranscript).trim();
        this.stop();
        if (!text) {
          onError("no-speech");
        } else {
          onResult({ transcript: text, confidence: bestConfidence });
        }
      };
      this._finishCallback = finalize;

    const resetSilenceTimeout = () => {
      clearTimeout(this.initialTimer);
      clearTimeout(this.silenceTimer);
      this.silenceTimer = setTimeout(finalize, 2000);
    };

    this.initialTimer = setTimeout(() => {
      if (!resolved) finalize();
    }, 7000);

    rec.onresult = (event) => {
      let interim = "";
      finalTranscript = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const phrase = res[0]?.transcript || "";
        if (typeof res[0]?.confidence === "number" && res[0].confidence > 0) {
          bestConfidence = res[0].confidence;
        }
        if (res.isFinal) {
          finalTranscript += ` ${phrase}`;
        } else {
          interim += ` ${phrase}`;
        }
      }
      latestTranscript = `${finalTranscript} ${interim}`.trim();
      if (typeof onInterim === "function" && latestTranscript) {
        onInterim({ text: latestTranscript, level: 65, heardSpeech: true });
      }
      resetSilenceTimeout();
    };

    rec.onerror = (event) => {
      if (resolved) return;
      resolved = true;
      this.stop();
      onError(event?.error || "audio-capture");
    };

    rec.onend = () => {
      if (!resolved && this.active) {
        finalize();
      }
    };

    try {
      rec.start();
    } catch {
      this.stop();
      onError("start-failed");
    }
  }
}
