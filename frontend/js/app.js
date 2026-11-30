import { apiUrl } from "./api.js";
import {
  addActivityLog,
  getEmergencyContacts,
  getHomePlace,
  getPrimaryContact,
  loadData,
  loadMode,
  resetData,
  saveData,
  saveMode,
} from "./store.js";
import { getMessages, getTtsMessages, normalizeLang } from "./i18n.js";
import { classifyIntent, detectLanguage, parseThreeChoice, parseYesNo } from "./nlu.js";
import {
  VoiceRecognizer,
  engineCapabilities,
  playChime,
  refreshEngineCapabilities,
  speakText,
  stopSpeaking,
  triggerVibration,
} from "./speech.js";

const MOCK_GPS = {
  place: "MG Road Metro",
  city: "Bengaluru",
  coords: "12.9756° N, 77.6066° E",
};

const CARETAKER_PIN = "1234";
const HOLD_DURATION_MS = 3000;

const state = {
  mode: loadMode(),
  data: loadData(),
  voicePhase: "idle", // idle | listening | thinking | speaking | error
  pendingPrompt: null, // null | { kind, lang, contact?, place? }
  consecutiveFailures: 0,
  noiseRetries: 0,
  flowToken: 0,
  lastLang: "en",
  noisyMode: false,
  offlineMode: typeof navigator !== "undefined" ? !navigator.onLine : false,
  pinEntry: "",
  activeFlowCard: null,
  routeController: null,
};

const recognizer = new VoiceRecognizer();

// DOM references
const el = {
  elderView: document.getElementById("elderView"),
  caretakerView: document.getElementById("caretakerView"),
  voiceCanvasBtn: document.getElementById("voiceCanvasBtn"),
  liveTranscriptBar: document.getElementById("liveTranscriptBar"),
  liveTranscriptTag: document.getElementById("liveTranscriptTag"),
  liveLevelMeter: document.getElementById("liveLevelMeter"),
  liveLevelFill: document.getElementById("liveLevelFill"),
  liveTranscriptValue: document.getElementById("liveTranscriptValue"),
  voiceOrbIcon: document.getElementById("voiceOrbIcon"),
  voiceStateText: document.getElementById("voiceStateText"),
  voiceSubText: document.getElementById("voiceSubText"),
  thinkingProgressWrap: document.getElementById("thinkingProgressWrap"),
  stepCaptured: document.getElementById("stepCaptured"),
  stepThinking: document.getElementById("stepThinking"),
  stepAnswer: document.getElementById("stepAnswer"),
  thinkingElapsedText: document.getElementById("thinkingElapsedText"),
  thinkingActionsBar: document.getElementById("thinkingActionsBar"),
  cancelThinkingBtn: document.getElementById("cancelThinkingBtn"),
  retryThinkingBtn: document.getElementById("retryThinkingBtn"),
  transcriptBox: document.getElementById("transcriptBox"),
  transcriptText: document.getElementById("transcriptText"),
  replyBox: document.getElementById("replyBox"),
  replyText: document.getElementById("replyText"),
  flowOverlay: document.getElementById("flowOverlay"),
  sosBtn: document.getElementById("sosBtn"),
  activeLangPill: document.getElementById("activeLangPill"),
  offlineBadge: document.getElementById("offlineBadge"),
  alarmBadge: document.getElementById("alarmBadge"),
  hapticPulseBadge: document.getElementById("hapticPulseBadge"),

  caretakerLockBtn: document.getElementById("caretakerLockBtn"),
  caretakerLockLabel: document.getElementById("caretakerLockLabel"),
  lockProgressArc: document.getElementById("lockProgressArc"),

  pinModal: document.getElementById("pinModal"),
  pinDots: document.getElementById("pinDots"),
  pinError: document.getElementById("pinError"),
  pinCancelBtn: document.getElementById("pinCancelBtn"),
  pinBackspaceBtn: document.getElementById("pinBackspaceBtn"),

  exitCaretakerBtn: document.getElementById("exitCaretakerBtn"),
  elderNameInput: document.getElementById("elderNameInput"),
  asrLangSelect: document.getElementById("asrLangSelect"),
  placesList: document.getElementById("placesList"),
  addPlaceBtn: document.getElementById("addPlaceBtn"),
  contactsList: document.getElementById("contactsList"),
  addContactBtn: document.getElementById("addContactBtn"),
  memoryList: document.getElementById("memoryList"),
  addMemoryBtn: document.getElementById("addMemoryBtn"),
  saveProfileBtn: document.getElementById("saveProfileBtn"),
  profileSaveStatus: document.getElementById("profileSaveStatus"),
  saveMemoryBtn: document.getElementById("saveMemoryBtn"),
  memorySaveStatus: document.getElementById("memorySaveStatus"),
  aiModeLocalCard: document.getElementById("aiModeLocalCard"),
  aiModeLocalRadio: document.getElementById("aiModeLocalRadio"),
  aiModeLocalBadge: document.getElementById("aiModeLocalBadge"),
  aiModeCloudCard: document.getElementById("aiModeCloudCard"),
  aiModeCloudRadio: document.getElementById("aiModeCloudRadio"),
  aiModeCloudBadge: document.getElementById("aiModeCloudBadge"),
  cloudShowcaseNotice: document.getElementById("cloudShowcaseNotice"),
  downloadLocalModelsBtn: document.getElementById("downloadLocalModelsBtn"),
  localDownloadProgressWrap: document.getElementById("localDownloadProgressWrap"),
  localDownloadBar: document.getElementById("localDownloadBar"),
  localDownloadText: document.getElementById("localDownloadText"),
  activeItemsList: document.getElementById("activeItemsList"),
  activityLogList: document.getElementById("activityLogList"),
  clearLogsBtn: document.getElementById("clearLogsBtn"),
  resetDemoBtn: document.getElementById("resetDemoBtn"),

  desktopDemoDrawer: document.getElementById("desktopDemoDrawer"),
  toggleDrawerBtn: document.getElementById("toggleDrawerBtn"),
  drawerBody: document.getElementById("drawerBody"),
  drawerChevron: document.getElementById("drawerChevron"),
  desktopDemoMount: document.getElementById("desktopDemoMount"),
  hubDemoMount: document.getElementById("hubDemoMount"),
  demoControlsTemplate: document.getElementById("demoControlsTemplate"),
};

// ==================== VISUAL HAPTIC & STATUS HELPERS ====================
let pulseTimer = null;
function showHapticPulse(pulses) {
  clearTimeout(pulseTimer);
  const label = pulses === 1 ? "• Mic Open" : pulses === 2 ? "•• Confirmed" : "••• Alert";
  el.hapticPulseBadge.textContent = label;
  el.hapticPulseBadge.classList.remove("hidden");
  pulseTimer = setTimeout(() => {
    el.hapticPulseBadge.classList.add("hidden");
  }, 1800);
}

function vibrate(pulses) {
  triggerVibration(pulses, showHapticPulse);
}

function getPreferredLang() {
  return normalizeLang(state.data.asrLang || "en-IN");
}

function updateTopBadges() {
  if (el.activeLangPill) {
    el.activeLangPill.textContent =
      state.lastLang === "hi" ? "HI" : state.lastLang === "hinglish" ? "HINGLISH" : "EN";
  }
  el.offlineBadge.classList.toggle("hidden", !state.offlineMode);

  const upcomingAlarm = (state.data.alarms || []).find((a) => !a.triggered);
  if (upcomingAlarm) {
    el.alarmBadge.textContent = `⏰ ${upcomingAlarm.displayTime}`;
    el.alarmBadge.classList.remove("hidden");
  } else {
    el.alarmBadge.classList.add("hidden");
  }
}

function updateLiveTranscriptBar({ visible, tag = "", text = "", level = null } = {}) {
  if (!el.liveTranscriptBar) return;
  if (!visible) {
    el.liveTranscriptBar.classList.add("hidden");
    return;
  }
  el.liveTranscriptBar.classList.remove("hidden");
  el.liveTranscriptTag.textContent = tag;
  el.liveTranscriptValue.textContent = text;
  if (typeof level === "number") {
    el.liveLevelMeter.classList.remove("hidden");
    el.liveLevelFill.style.width = `${Math.max(8, Math.min(100, level))}%`;
  } else {
    el.liveLevelMeter.classList.add("hidden");
  }
}

let thinkingTimer = null;
let thinkingStartedAt = 0;

function stopThinkingTicker() {
  if (thinkingTimer) {
    clearInterval(thinkingTimer);
    thinkingTimer = null;
  }
  if (el.thinkingProgressWrap) {
    el.thinkingProgressWrap.classList.add("hidden");
  }
  if (el.thinkingActionsBar) {
    el.thinkingActionsBar.classList.add("hidden");
  }
}

function startThinkingTicker(subMsg) {
  stopThinkingTicker();
  thinkingStartedAt = performance.now();
  const msg = getMessages(state.lastLang);
  if (el.stepCaptured) el.stepCaptured.textContent = `✓ ${msg.stepCaptured}`;
  if (el.stepThinking) el.stepThinking.textContent = `● ${msg.stepThinking}...`;
  if (el.stepAnswer) el.stepAnswer.textContent = `○ ${msg.stepAnswer}`;
  if (el.thinkingProgressWrap) {
    el.thinkingProgressWrap.classList.remove("hidden");
  }
  if (el.thinkingActionsBar) {
    el.thinkingActionsBar.classList.remove("hidden");
  }
  const updateElapsed = () => {
    if (!el.thinkingElapsedText) return;
    const secs = ((performance.now() - thinkingStartedAt) / 1000).toFixed(1);
    const baseText = subMsg || msg.thinkingSub;
    el.thinkingElapsedText.textContent =
      Number(secs) >= 3.0 ? `${baseText} (${secs}s • almost ready...)` : `${baseText} (${secs}s)`;
  };
  updateElapsed();
  thinkingTimer = setInterval(updateElapsed, 200);
}

function setVoicePhase(phase, { stateLabel, subLabel, transcript, reply, preserveReply = false, keepTranscriptBar = false } = {}) {
  state.voicePhase = phase;
  el.voiceCanvasBtn.classList.remove("state-idle", "state-listening", "state-thinking", "state-speaking", "state-error");
  el.voiceCanvasBtn.classList.add(`state-${phase}`);

  if (phase !== "thinking") {
    stopThinkingTicker();
  }
  if (phase === "idle" && !state.pendingPrompt) {
    state.lastLang = getPreferredLang();
    updateTopBadges();
  }

  const msg = getMessages(state.lastLang);
  const icons = {
    idle: "🎙️",
    listening: "👂",
    thinking: "💭",
    speaking: "🔊",
    error: "⚠️",
  };
  el.voiceOrbIcon.textContent = icons[phase] || "🎙️";

  if (phase === "idle") {
    el.voiceStateText.textContent = stateLabel || msg.tapToSpeak;
    el.voiceSubText.textContent = subLabel || msg.tapSub;
  } else if (phase === "listening") {
    el.voiceStateText.textContent = stateLabel || msg.listening;
    el.voiceSubText.textContent = subLabel || msg.listeningSub;
  } else if (phase === "thinking") {
    el.voiceStateText.textContent = stateLabel || msg.thinking;
    el.voiceSubText.textContent = subLabel || msg.thinkingSub;
    startThinkingTicker(subLabel || msg.thinkingSub);
  } else if (phase === "speaking") {
    el.voiceStateText.textContent = stateLabel || msg.speaking;
    el.voiceSubText.textContent = subLabel || "";
  } else if (phase === "error") {
    el.voiceStateText.textContent = stateLabel || msg.noiseTitle;
    el.voiceSubText.textContent = subLabel || "";
  }

  if (transcript) {
    const cleanPrompt = `"${transcript}"`;
    el.transcriptText.textContent = `${msg.youAskedLabel}: ${cleanPrompt}`;
    el.transcriptBox.classList.remove("hidden");
    updateLiveTranscriptBar({
      visible: true,
      tag: `${msg.youAskedLabel} (${state.lastLang.toUpperCase()})`,
      text: cleanPrompt,
      level: null,
    });
  } else if (phase === "listening") {
    el.transcriptBox.classList.add("hidden");
    updateLiveTranscriptBar({
      visible: true,
      tag: "🎙️ Listening",
      text: state.lastLang === "hi" ? "बोलिए — सुन रहा हूँ..." : "Speak now — listening...",
      level: 10,
    });
  } else if (phase === "thinking" && !keepTranscriptBar) {
    el.transcriptBox.classList.add("hidden");
    updateLiveTranscriptBar({
      visible: true,
      tag: "💭 Thinking",
      text: subLabel || msg.capturingSub,
      level: null,
    });
  } else if (phase === "idle") {
    el.transcriptBox.classList.add("hidden");
    if (!state.activeFlowCard) {
      updateLiveTranscriptBar({ visible: false });
    }
  }

  if (reply) {
    el.replyText.textContent = reply;
    el.replyBox.classList.remove("hidden");
  } else if (!preserveReply && (phase === "idle" || phase === "listening" || phase === "thinking")) {
    el.replyBox.classList.add("hidden");
  }
}

function clearFlowOverlay() {
  state.activeFlowCard = null;
  el.flowOverlay.innerHTML = "";
  el.flowOverlay.className = "flow-overlay hidden";
  updateLiveTranscriptBar({ visible: false });
}

function renderFlowOverlay(html, extraClass = "") {
  el.flowOverlay.className = `flow-overlay ${extraClass}`.trim();
  el.flowOverlay.innerHTML = html;
}

function getActiveAiMode() {
  if (!state.offlineMode && state.data.aiHostingMode === "local" && engineCapabilities.local_models_ready) {
    return "local";
  }
  return "cloud";
}

function getSttKeyterms() {
  const terms = [state.data.elderName];
  (state.data.contacts || []).forEach((c) => terms.push(c.name, c.role));
  (state.data.places || []).forEach((p) => terms.push(p.label, p.shortName));
  (state.data.memoryVault || []).forEach((m) => terms.push(m.title));
  return [...new Set(terms.map((t) => (t || "").trim()).filter(Boolean))];
}

async function speakAndFinish(text, lang, { reopenMicAfter = false, keepOverlay = false, ttsText = null } = {}) {
  const token = ++state.flowToken;
  state.lastLang = normalizeLang(lang);
  updateTopBadges();
  setVoicePhase("speaking", { reply: text, subLabel: "" });
  await speakText(ttsText || text, state.lastLang, { offline: state.offlineMode, aiMode: getActiveAiMode() });

  if (token !== state.flowToken) return;

  if (!keepOverlay) {
    clearFlowOverlay();
  }
  if (reopenMicAfter) {
    openMic({ keepPending: true, keepOverlay: true });
  } else {
    setVoicePhase("idle");
  }
}

// ==================== VOICE CAPTURE & PIPELINE ====================
function openMic({ keepPending = false, keepOverlay = false, fromNoise = false } = {}) {
  if (state.mode !== "elder") {
    switchMode("elder");
  }
  state.flowToken += 1;
  stopSpeaking();
  if (!keepPending) {
    state.pendingPrompt = null;
    state.lastLang = getPreferredLang();
    updateTopBadges();
  }
  if (!keepOverlay) {
    clearFlowOverlay();
  }
  if (!fromNoise) {
    state.noiseRetries = 0;
  }

  playChime("mic");
  vibrate(1);
  if (fromNoise) {
    const msg = getMessages(state.lastLang);
    setVoicePhase("listening", {
      stateLabel: `${msg.noiseTitle} • Listening...`,
      subLabel: msg.noise,
      reply: msg.noise,
      preserveReply: true,
    });
  } else {
    setVoicePhase("listening");
  }

  recognizer.listen({
    lang: state.data.asrLang || "en-IN",
    offline: state.offlineMode,
    aiMode: getActiveAiMode(),
    keyterms: getSttKeyterms(),
    onInterim: (interim) => {
      const text = typeof interim === "string" ? interim : interim?.text || "";
      const level = typeof interim === "object" && typeof interim?.level === "number" ? interim.level : 25;
      const heard = typeof interim === "object" ? Boolean(interim?.heardSpeech) : Boolean(text);
      if (text) {
        el.transcriptText.textContent = `"${text}"`;
        el.transcriptBox.classList.remove("hidden");
        updateLiveTranscriptBar({
          visible: true,
          tag: heard ? "🎙️ Hearing You" : "🎙️ Listening",
          text,
          level,
        });
      }
    },
    onTranscribing: ({ previewText } = {}) => {
      const msg = getMessages(state.lastLang);
      playChime("thinking");
      setVoicePhase("thinking", {
        subLabel: msg.capturingSub,
        transcript: previewText || "",
      });
    },
    onResult: ({ transcript, confidence, detectedLang }) => {
      state.noiseRetries = 0;
      handleUtterance(transcript, { asrConfidence: confidence, hintLang: detectedLang || null });
    },
    onError: (err) => {
      if (fromNoise) {
        const msg = getMessages(state.lastLang);
        setVoicePhase("error", {
          stateLabel: msg.noiseTitle,
          subLabel: msg.noise,
          reply: msg.noise,
        });
        return;
      }
      if (err === "no-speech" || err === "audio-capture") {
        if (state.noiseRetries >= 1) {
          state.noiseRetries = 0;
          setVoicePhase("idle");
          return;
        }
        handleNoiseRecovery(state.lastLang);
      } else {
        // Mic unavailable or blocked: gracefully return to idle without technical jargon
        setVoicePhase("idle", {
          subLabel: "Mic unavailable — tap Demo Controls or try again",
        });
      }
    },
  });
}

async function handleNoiseRecovery(lang) {
  const token = ++state.flowToken;
  const msg = getMessages(lang);
  const tts = getTtsMessages(lang);
  state.noiseRetries += 1;
  vibrate(3);
  setVoicePhase("error", {
    stateLabel: msg.noiseTitle,
    subLabel: msg.noise,
    reply: msg.noise,
  });
  addActivityLog(state.data, {
    type: "noise",
    title: "Background noise / low confidence",
    detail: "Prompted user gently and reopened microphone.",
    lang,
  });
  renderLogs();
  await Promise.all([
    speakText(tts.noise, lang, { offline: state.offlineMode }),
    new Promise((r) => setTimeout(r, 900)),
  ]);
  if (token !== state.flowToken) return;
  openMic({
    keepPending: Boolean(state.pendingPrompt),
    keepOverlay: Boolean(state.activeFlowCard),
    fromNoise: true,
  });
}

function cancelInFlightInteraction({ reopenMic = false } = {}) {
  state.flowToken += 1;
  recognizer.stop();
  if (state.routeController) {
    try {
      state.routeController.abort();
    } catch {
      // Ignore abort errors
    }
    state.routeController = null;
  }
  stopSpeaking();
  stopThinkingTicker();
  clearFlowOverlay();
  state.pendingPrompt = null;
  if (reopenMic) {
    openMic();
  } else {
    setVoicePhase("idle", { subLabel: "Stopped — tap to ask a fresh question" });
  }
}

async function routeWithLlmAgent(utterance, lang) {
  const mode = getActiveAiMode();
  const modeReady =
    mode === "cloud"
      ? Boolean(engineCapabilities.cloud_ready)
      : Boolean(engineCapabilities.local_llm_ready);
  if (state.offlineMode || !modeReady) return null;
  if (state.routeController) {
    try {
      state.routeController.abort();
    } catch {
      // Ignore
    }
  }
  const controller = new AbortController();
  state.routeController = controller;
  try {
    const timer = setTimeout(() => controller.abort(), 60000);
    const res = await fetch(apiUrl("/api/agent/route"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        utterance,
        lang,
        mode: getActiveAiMode(),
        context: {
          elderName: state.data.elderName,
          places: state.data.places,
          contacts: state.data.contacts,
          memoryVault: state.data.memoryVault,
          alarms: state.data.alarms,
          activeCab: state.data.activeCab,
          offline: state.offlineMode,
        },
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    if (state.routeController === controller) {
      state.routeController = null;
    }
  }
}

async function handleUtterance(rawText, { asrConfidence = 0.92, hintLang = null } = {}) {
  const flowToken = ++state.flowToken;
  recognizer.stop();
  if (state.mode !== "elder") {
    switchMode("elder");
  }

  const detectedLang = detectLanguage(rawText, state.data.asrLang, hintLang);
  state.lastLang = detectedLang;

  playChime("thinking");
  setVoicePhase("thinking", { transcript: rawText, subLabel: getMessages(detectedLang).thinkingSub });
  // Yield one paint frame so the captured question and Thinking progress bar appear immediately
  await new Promise((r) => requestAnimationFrame(r));
  if (flowToken !== state.flowToken) return;

  if (state.noisyMode || asrConfidence < 0.45) {
    await handleNoiseRecovery(detectedLang);
    return;
  }

  if (state.pendingPrompt) {
    const handled = await handlePendingResponse(rawText, detectedLang);
    if (handled || flowToken !== state.flowToken) return;
  }

  // Always let the LLM agent route first when online & ready; fall back to rule NLU only offline/unavailable
  const llmResult = await routeWithLlmAgent(rawText, detectedLang);
  if (flowToken !== state.flowToken) return;
  const result = llmResult || classifyIntent(rawText, state.data, { asrConfidence, hintLang });

  if (llmResult?.tool_call) {
    addActivityLog(state.data, {
      type: "voice",
      title: `LLM Tool: ${llmResult.tool_call.name} (${llmResult.tool_call.provider_mode || "mock"})`,
      detail: `Engine: ${llmResult.engine || "qwen2.5-1.5b-instruct"} • Input: "${rawText}"`,
      lang: detectedLang,
    });
    renderLogs();
  }

  if (result.intent === "NOISE") {
    await handleNoiseRecovery(detectedLang);
    return;
  }

  if (result.intent === "SOS") {
    state.pendingPrompt = null;
    state.consecutiveFailures = 0;
    await executeSosFlow(detectedLang, rawText);
    return;
  }

  if (result.intent === "BOOK_CAB") {
    state.consecutiveFailures = 0;
    await startBookCabFlow(result.place || getHomePlace(state.data), detectedLang, rawText);
    return;
  }

  if (result.intent === "CALL_CONTACT") {
    state.consecutiveFailures = 0;
    const targetContact = result.contact || getPrimaryContact(state.data);
    if (result.confidence === "medium") {
      await askConfirmCall(targetContact, detectedLang, rawText);
    } else {
      await executeCallFlow(targetContact, detectedLang, rawText);
    }
    return;
  }

  if (result.intent === "GENERAL_ANSWER") {
    state.consecutiveFailures = 0;
    await executeGeneralAnswerFlow(result.title || "SaathiVoice Answer", result.answer || "", detectedLang, rawText);
    return;
  }

  if (result.intent === "MEMORY_RECALL") {
    state.consecutiveFailures = 0;
    await executeMemoryRecallFlow(result.memoryItem, detectedLang, rawText);
    return;
  }

  if (result.intent === "MEMORY_MISSING") {
    state.consecutiveFailures = 0;
    await executeMissingMemoryFlow(detectedLang, rawText);
    return;
  }

  if (result.intent === "SET_ALARM") {
    state.consecutiveFailures = 0;
    await executeAlarmFlow(result.time, detectedLang, rawText);
    return;
  }

  // Unrecognized input escalation (1st failure -> 3 choices, 2nd failure -> human fallback)
  await handleUnrecognizedInput(detectedLang, rawText);
}

async function handlePendingResponse(rawText, lang) {
  const pending = state.pendingPrompt;

  if (pending.kind === "THREE_CHOICES") {
    const choice = parseThreeChoice(rawText);
    if (choice === "CAB") {
      state.pendingPrompt = null;
      await startBookCabFlow(getHomePlace(state.data), lang, rawText);
      return true;
    }
    if (choice === "CALL") {
      state.pendingPrompt = null;
      await executeCallFlow(getPrimaryContact(state.data), lang, rawText);
      return true;
    }
    if (choice === "MEMORY") {
      state.pendingPrompt = null;
      const bpItem = state.data.memoryVault[0];
      if (bpItem) await executeMemoryRecallFlow(bpItem, lang, rawText);
      return true;
    }
    state.pendingPrompt = null;
    return false;
  }

  const yn = parseYesNo(rawText);
  if (!yn) {
    // User asked something new instead of Yes/No
    state.pendingPrompt = null;
    return false;
  }

  const promptLang = pending.lang || lang;
  const msg = getMessages(promptLang);
  const tts = getTtsMessages(promptLang);
  state.pendingPrompt = null;

  if (pending.kind === "CAB_CONFIRM") {
    if (yn === "YES") {
      await confirmCabBooking(pending.place, promptLang);
    } else {
      clearFlowOverlay();
      await speakAndFinish(msg.cabCancelled, promptLang, { ttsText: tts.cabCancelled });
    }
    return true;
  }

  if (["CALL_CONFIRM", "MISSING_MEMORY_CALL", "OFFLINE_CAB_CALL", "HUMAN_FALLBACK_CALL"].includes(pending.kind)) {
    if (yn === "YES") {
      await executeCallFlow(pending.contact, promptLang, rawText);
    } else {
      clearFlowOverlay();
      await speakAndFinish(msg.cabCancelled, promptLang, { ttsText: tts.cabCancelled });
    }
    return true;
  }

  return false;
}

// ==================== FLOW 1: BOOK CAB HOME ====================
async function startBookCabFlow(place, lang, rawText) {
  const msg = getMessages(lang);
  const tts = getTtsMessages(lang);
  const primary = getPrimaryContact(state.data);

  if (state.offlineMode) {
    const reply = msg.offlineCab(primary.name);
    const ttsReply = tts.offlineCab(primary.name);
    state.pendingPrompt = { kind: "OFFLINE_CAB_CALL", contact: primary, lang };
    showYesNoOverlay({
      badge: "Offline • Cab Unavailable",
      title: reply,
      detail: `Call ${primary.name} (${primary.phone})?`,
      lang,
      onYes: () => confirmPendingYes(),
      onNo: () => cancelPendingNo(),
    });
    addActivityLog(state.data, {
      type: "cab",
      title: "Offline cab fallback",
      detail: `Input: "${rawText}" → Offered to call ${primary.name}.`,
      lang,
    });
    renderLogs();
    await speakAndFinish(reply, lang, { reopenMicAfter: true, keepOverlay: true, ttsText: ttsReply });
    return;
  }

  const askText = msg.cabAsk(place.shortName || place.label);
  const ttsAsk = tts.cabAsk(place.shortName || place.label);
  state.pendingPrompt = { kind: "CAB_CONFIRM", place, lang };

  showYesNoOverlay({
    badge: `📍 GPS: ${MOCK_GPS.place}`,
    title: askText,
    detail: `<strong>To:</strong> ${place.address}`,
    lang,
    onYes: () => confirmPendingYes(),
    onNo: () => cancelPendingNo(),
  });

  addActivityLog(state.data, {
    type: "cab",
    title: "Cab confirmation requested",
    detail: `"${rawText}" → Pickup: ${MOCK_GPS.place}, Drop: ${place.address}`,
    lang,
  });
  renderLogs();

  await speakAndFinish(askText, lang, { reopenMicAfter: true, keepOverlay: true, ttsText: ttsAsk });
}

async function confirmCabBooking(place, lang) {
  const msg = getMessages(lang);
  const tts = getTtsMessages(lang);
  const primary = getPrimaryContact(state.data);
  let eta = 4;
  let plate = "KA-01-AB-1234";
  let pickup = MOCK_GPS.place;

  if (!state.offlineMode) {
    try {
      const res = await fetch(apiUrl("/api/tools/cab/confirm"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ place, contact: primary }),
      });
      if (res.ok) {
        const booking = await res.json();
        eta = booking.eta_mins || eta;
        plate = booking.vehicle_plate || plate;
        pickup = booking.pickup || pickup;
      }
    } catch {
      // Offline / local fallback
    }
  }

  state.data.activeCab = {
    pickup,
    drop: place.address,
    eta,
    plate,
    bookedAt: new Date().toISOString(),
  };
  saveData(state.data);

  vibrate(2);
  playChime("confirm");

  const reply = msg.cabBooked(eta, primary.name);
  const ttsReply = tts.cabBooked(eta, primary.name);
  state.activeFlowCard = "CAB_BOOKED";
  renderFlowOverlay(`
    <div class="flow-header">
      <span class="flow-badge">🚕 Cab Confirmed</span>
      <h2 class="flow-title">Cab Booked • ${eta} mins • ${plate}</h2>
      <p class="flow-subtitle">${reply}</p>
    </div>
    <div class="flow-detail-card">
      <div><strong>Pickup:</strong> ${MOCK_GPS.place}</div>
      <div><strong>Drop:</strong> ${place.address}</div>
      <div><strong>Alert sent:</strong> ${primary.name} (${primary.role})</div>
    </div>
    <button type="button" class="giant-btn giant-btn--primary" id="flowDoneBtn">Done • Tap to Speak</button>
  `);
  document.getElementById("flowDoneBtn")?.addEventListener("click", () => {
    clearFlowOverlay();
    setVoicePhase("idle");
  });

  addActivityLog(state.data, {
    type: "cab",
    title: `Cab Booked (${plate})`,
    detail: `${MOCK_GPS.place} → ${place.address}. Notified ${primary.name}.`,
    lang,
  });
  renderActiveItems();
  renderLogs();

  await speakAndFinish(reply, lang, { keepOverlay: true, ttsText: ttsReply });
}

// ==================== FLOW 2: CALL BY RELATIONSHIP ====================
async function askConfirmCall(contact, lang, rawText) {
  const msg = getMessages(lang);
  const tts = getTtsMessages(lang);
  const prompt = msg.confirmCall(contact.name);
  const ttsPrompt = tts.confirmCall(contact.name);
  state.pendingPrompt = { kind: "CALL_CONFIRM", contact, lang };

  showYesNoOverlay({
    badge: "📞 Confirm Call",
    title: prompt,
    detail: `<strong>${contact.role}:</strong> ${contact.name} (${contact.phone})`,
    lang,
    onYes: () => confirmPendingYes(),
    onNo: () => cancelPendingNo(),
  });

  addActivityLog(state.data, {
    type: "voice",
    title: `Ambiguous call check (${contact.name})`,
    detail: `Input: "${rawText}" → Asked yes/no confirmation.`,
    lang,
  });
  renderLogs();

  await speakAndFinish(prompt, lang, { reopenMicAfter: true, keepOverlay: true, ttsText: ttsPrompt });
}

async function executeCallFlow(contact, lang, rawText) {
  const msg = getMessages(lang);
  const tts = getTtsMessages(lang);
  vibrate(2);
  playChime("confirm");

  const reply = msg.calling(contact.name);
  const ttsReply = tts.calling(contact.name);
  state.activeFlowCard = "CALLING";

  renderFlowOverlay(
    `
    <div class="flow-header">
      <span class="flow-badge">📞 Connected</span>
      <h2 class="flow-title">Calling ${contact.name}</h2>
      <p class="flow-subtitle">${contact.role} • ${contact.phone}</p>
    </div>
    <div class="flow-detail-card" style="text-align:center;">
      ${reply}
    </div>
    <button type="button" class="giant-btn giant-btn--no" id="endCallBtn">
      ${msg.endCallLabel}
    </button>
    `,
    "flow-overlay--calling"
  );

  document.getElementById("endCallBtn")?.addEventListener("click", async () => {
    stopSpeaking();
    clearFlowOverlay();
    setVoicePhase("idle", { subLabel: msg.callEnded });
  });

  addActivityLog(state.data, {
    type: "call",
    title: `Calling ${contact.name} (${contact.role})`,
    detail: `Trigger: "${rawText}" → Dialing ${contact.phone}`,
    lang,
  });
  renderLogs();

  await speakAndFinish(reply, lang, { keepOverlay: true, ttsText: ttsReply });
}

// ==================== FLOW 3: LOST / EMERGENCY SOS ====================
async function executeSosFlow(lang, rawText = "SOS Button") {
  recognizer.stop();
  stopSpeaking();
  state.pendingPrompt = null;
  state.consecutiveFailures = 0;

  const msg = getMessages(lang);
  const tts = getTtsMessages(lang);
  const emergencyList = getEmergencyContacts(state.data);
  const names = emergencyList.map((c) => c.name);
  const reply = msg.sosSent(names);
  const ttsReply = tts.sosSent(names);

  vibrate(3);
  state.activeFlowCard = "SOS";

  renderFlowOverlay(
    `
    <div class="flow-header">
      <span class="flow-badge">🆘 EMERGENCY ALERT SENT</span>
      <h2 class="flow-title">Location sent to ${names.join(" & ")}</h2>
      <p class="flow-subtitle">${reply}</p>
    </div>
    <div class="flow-detail-card">
      <div><strong>Live GPS:</strong> ${MOCK_GPS.place}, ${MOCK_GPS.city}</div>
      <div><strong>Coords:</strong> ${MOCK_GPS.coords}</div>
      <div><strong>Channel:</strong> ${state.offlineMode ? "Offline SMS Fallback Queue" : "Live Alert + SMS Backup"}</div>
    </div>
    <button type="button" class="giant-btn giant-btn--secondary" id="dismissSosBtn">
      I Am Safe • Close
    </button>
    `,
    "flow-overlay--sos"
  );

  document.getElementById("dismissSosBtn")?.addEventListener("click", () => {
    stopSpeaking();
    clearFlowOverlay();
    setVoicePhase("idle");
  });

  addActivityLog(state.data, {
    type: "sos",
    title: `URGENT SOS → ${names.join(" & ")}`,
    detail: `Trigger: "${rawText}" • GPS: ${MOCK_GPS.place} (${MOCK_GPS.coords}) • ${
      state.offlineMode ? "SMS Fallback" : "Online + SMS"
    }`,
    lang,
  });
  renderLogs();

  await speakAndFinish(reply, lang, { keepOverlay: true, ttsText: ttsReply });
}

async function executeGeneralAnswerFlow(title, answer, lang, rawText) {
  const msg = getMessages(lang);
  const displayAnswer = (answer || "").trim() || "I am here to help.";
  vibrate(2);
  state.activeFlowCard = "GENERAL_ANSWER";

  renderFlowOverlay(`
    <div class="flow-header">
      <span class="flow-badge">💬 ${escapeHtml(title)}</span>
      <div class="qa-question-quote">${escapeHtml(msg.youAskedLabel)}: "${escapeHtml(rawText)}"</div>
      <div class="flow-memory-answer">${escapeHtml(displayAnswer)}</div>
      <div id="qaAudioStatus" class="qa-audio-status">${escapeHtml(msg.speakingBadge)}</div>
    </div>
    <div class="yesno-split" style="flex:0; min-height: 92px;">
      <button type="button" class="giant-btn giant-btn--primary" id="repeatQaBtn">🔊 ${msg.repeatLabel}</button>
      <button type="button" class="giant-btn giant-btn--secondary" id="doneQaBtn">Done</button>
    </div>
  `);

  document.getElementById("repeatQaBtn")?.addEventListener("click", async () => {
    const statusEl = document.getElementById("qaAudioStatus");
    if (statusEl) statusEl.textContent = msg.speakingBadge;
    await speakAndFinish(displayAnswer, lang, { keepOverlay: true });
    if (statusEl) statusEl.textContent = msg.answeredBadge;
  });
  document.getElementById("doneQaBtn")?.addEventListener("click", () => {
    stopSpeaking();
    clearFlowOverlay();
    setVoicePhase("idle");
  });

  addActivityLog(state.data, {
    type: "voice",
    title: title,
    detail: `Query: "${rawText}" → ${displayAnswer}`,
    lang,
  });
  renderLogs();

  await speakAndFinish(displayAnswer, lang, { keepOverlay: true });
  const statusEl = document.getElementById("qaAudioStatus");
  if (statusEl) statusEl.textContent = msg.answeredBadge;
}

// ==================== FLOW 4: MEMORY VAULT RECALL ====================
async function executeMemoryRecallFlow(memoryItem, lang, rawText) {
  const msg = getMessages(lang);
  const tts = getTtsMessages(lang);
  const localized = (memoryItem.localizedAnswers && memoryItem.localizedAnswers[lang]) || memoryItem.answer;
  const ttsAnswer = (memoryItem.ttsAnswers && memoryItem.ttsAnswers[lang]) || localized;
  const spoken = `${localized} ${msg.memoryRepeatSuffix}`;
  const ttsSpoken = `${ttsAnswer} ${tts.memoryRepeatSuffix}`;

  vibrate(2);
  state.activeFlowCard = "MEMORY";

  renderFlowOverlay(`
    <div class="flow-header">
      <span class="flow-badge">🧠 ${escapeHtml(memoryItem.title)}</span>
      <div class="flow-memory-answer">${escapeHtml(localized)}</div>
    </div>
    <div class="yesno-split" style="flex:0; min-height: 92px;">
      <button type="button" class="giant-btn giant-btn--primary" id="repeatMemoryBtn">🔊 ${msg.repeatLabel}</button>
      <button type="button" class="giant-btn giant-btn--secondary" id="doneMemoryBtn">Done</button>
    </div>
  `);

  document.getElementById("repeatMemoryBtn")?.addEventListener("click", () => {
    speakAndFinish(spoken, lang, { keepOverlay: true, ttsText: ttsSpoken });
  });
  document.getElementById("doneMemoryBtn")?.addEventListener("click", () => {
    stopSpeaking();
    clearFlowOverlay();
    setVoicePhase("idle");
  });

  addActivityLog(state.data, {
    type: "memory",
    title: `Memory Recall: ${memoryItem.title}`,
    detail: `Query: "${rawText}" → Answered from Memory Vault.`,
    lang,
  });
  renderLogs();

  await speakAndFinish(spoken, lang, { keepOverlay: true, ttsText: ttsSpoken });
}

async function executeMissingMemoryFlow(lang, rawText) {
  const msg = getMessages(lang);
  const tts = getTtsMessages(lang);
  const primary = getPrimaryContact(state.data);
  const reply = msg.memoryMissing(primary.name);
  const ttsReply = tts.memoryMissing(primary.name);
  state.pendingPrompt = { kind: "MISSING_MEMORY_CALL", contact: primary, lang };

  vibrate(3);
  showYesNoOverlay({
    badge: "🧠 Not Saved",
    title: reply,
    detail: `No matching fact found in Memory Vault.`,
    lang,
    onYes: () => confirmPendingYes(),
    onNo: () => cancelPendingNo(),
  });

  addActivityLog(state.data, {
    type: "memory",
    title: "Missing Memory Fact (no hallucination)",
    detail: `Query: "${rawText}" → Offered to call ${primary.name}.`,
    lang,
  });
  renderLogs();

  await speakAndFinish(reply, lang, { reopenMicAfter: true, keepOverlay: true, ttsText: ttsReply });
}

// ==================== FLOW 5: EVERYDAY ACTION (ALARM) ====================
async function executeAlarmFlow(timeObj, lang, rawText) {
  const msg = getMessages(lang);
  const tts = getTtsMessages(lang);
  const reply = msg.alarmSet(timeObj.spokenPhrase);
  const ttsReply = tts.alarmSet(timeObj.ttsPhrase || timeObj.spokenPhrase);

  const alarmRecord = {
    id: `alarm-${Date.now()}`,
    hour24: timeObj.hour24,
    minute: timeObj.minute,
    displayTime: timeObj.displayTime,
    spokenPhrase: timeObj.spokenPhrase,
    ttsPhrase: timeObj.ttsPhrase || timeObj.spokenPhrase,
    lang,
    triggered: false,
  };
  state.data.alarms = [alarmRecord, ...(state.data.alarms || [])];
  saveData(state.data);
  updateTopBadges();

  vibrate(2);
  playChime("confirm");
  state.activeFlowCard = "ALARM";

  renderFlowOverlay(`
    <div class="flow-header">
      <span class="flow-badge">⏰ Local Alarm Set</span>
      <h2 class="flow-title">${timeObj.displayTime}</h2>
      <p class="flow-subtitle">${reply}</p>
    </div>
    <div class="flow-detail-card" style="text-align:center;">
      Saved locally on this device (${timeObj.spokenPhrase})
    </div>
    <button type="button" class="giant-btn giant-btn--primary" id="doneAlarmBtn">Done • Tap to Speak</button>
  `);

  document.getElementById("doneAlarmBtn")?.addEventListener("click", () => {
    clearFlowOverlay();
    setVoicePhase("idle");
  });

  addActivityLog(state.data, {
    type: "alarm",
    title: `Alarm Set: ${timeObj.displayTime}`,
    detail: `Input: "${rawText}"`,
    lang,
  });
  renderActiveItems();
  renderLogs();

  await speakAndFinish(reply, lang, { keepOverlay: true, ttsText: ttsReply });
}

// ==================== AMBIGUITY & FAILURE ESCALATION ====================
async function handleUnrecognizedInput(lang, rawText) {
  const msg = getMessages(lang);
  const tts = getTtsMessages(lang);
  const primary = getPrimaryContact(state.data);
  state.consecutiveFailures += 1;
  vibrate(3);

  if (state.consecutiveFailures === 1) {
    const reply = msg.firstFailChoices(primary.name);
    const ttsReply = tts.firstFailChoices(primary.name);
    state.pendingPrompt = { kind: "THREE_CHOICES", lang };
    state.activeFlowCard = "CHOICES";

    renderFlowOverlay(`
      <div class="flow-header">
        <span class="flow-badge">Choose One</span>
        <h2 class="flow-title">${reply}</h2>
      </div>
      <div class="choices-stack">
        <button type="button" class="choice-btn" id="choiceCabBtn">${msg.choiceCab}</button>
        <button type="button" class="choice-btn" id="choiceCallBtn">${msg.choiceCall(primary.name)}</button>
        <button type="button" class="choice-btn" id="choiceMemBtn">${msg.choiceMemory}</button>
      </div>
    `);

    document.getElementById("choiceCabBtn")?.addEventListener("click", () => {
      recognizer.stop();
      state.pendingPrompt = null;
      state.consecutiveFailures = 0;
      startBookCabFlow(getHomePlace(state.data), lang, "Choice: Cab");
    });
    document.getElementById("choiceCallBtn")?.addEventListener("click", () => {
      recognizer.stop();
      state.pendingPrompt = null;
      state.consecutiveFailures = 0;
      executeCallFlow(primary, lang, "Choice: Call");
    });
    document.getElementById("choiceMemBtn")?.addEventListener("click", () => {
      recognizer.stop();
      state.pendingPrompt = null;
      state.consecutiveFailures = 0;
      if (state.data.memoryVault[0]) {
        executeMemoryRecallFlow(state.data.memoryVault[0], lang, "Choice: Memory");
      }
    });

    addActivityLog(state.data, {
      type: "voice",
      title: "Unrecognized input (1st) → Offered 3 choices",
      detail: `Heard: "${rawText}"`,
      lang,
    });
    renderLogs();

    await speakAndFinish(reply, lang, { reopenMicAfter: true, keepOverlay: true, ttsText: ttsReply });
    return;
  }

  // 2+ consecutive failures -> human fallback
  const fallbackPrompt = msg.secondFailFallback(primary.name);
  const ttsFallback = tts.secondFailFallback(primary.name);
  state.pendingPrompt = { kind: "HUMAN_FALLBACK_CALL", contact: primary, lang };
  state.consecutiveFailures = 0;

  showYesNoOverlay({
    badge: "Need Help?",
    title: fallbackPrompt,
    detail: `Human fallback: ${primary.name} (${primary.phone})`,
    lang,
    onYes: () => confirmPendingYes(),
    onNo: () => cancelPendingNo(),
  });

  addActivityLog(state.data, {
    type: "voice",
    title: `Unrecognized input (2nd) → Human fallback (${primary.name})`,
    detail: `Heard: "${rawText}"`,
    lang,
  });
  renderLogs();

  await speakAndFinish(fallbackPrompt, lang, { reopenMicAfter: true, keepOverlay: true, ttsText: ttsFallback });
}

// ==================== SHARED YES / NO OVERLAY ====================
function showYesNoOverlay({ badge, title, detail, lang, onYes, onNo }) {
  const msg = getMessages(lang);
  state.activeFlowCard = "YES_NO";
  renderFlowOverlay(`
    <div class="flow-header">
      <span class="flow-badge">${badge}</span>
      <h2 class="flow-title">${title}</h2>
    </div>
    <div class="flow-detail-card">${detail}</div>
    <div class="yesno-split">
      <button type="button" class="giant-btn giant-btn--yes" id="overlayYesBtn">
        <span>${msg.yesLabel}</span>
        <small>${msg.yesSub}</small>
      </button>
      <button type="button" class="giant-btn giant-btn--no" id="overlayNoBtn">
        <span>${msg.noLabel}</span>
        <small>${msg.noSub}</small>
      </button>
    </div>
    <div class="mic-reopen-hint">🎙️ Listening for Yes or No...</div>
  `);

  document.getElementById("overlayYesBtn")?.addEventListener("click", onYes);
  document.getElementById("overlayNoBtn")?.addEventListener("click", onNo);
}

async function confirmPendingYes() {
  state.flowToken += 1;
  recognizer.stop();
  stopSpeaking();
  if (!state.pendingPrompt) return;
  await handlePendingResponse("yes", state.pendingPrompt.lang || state.lastLang);
}

async function cancelPendingNo() {
  state.flowToken += 1;
  recognizer.stop();
  stopSpeaking();
  if (!state.pendingPrompt) {
    clearFlowOverlay();
    setVoicePhase("idle");
    return;
  }
  await handlePendingResponse("no", state.pendingPrompt.lang || state.lastLang);
}

// ==================== CARETAKER 3-SECOND HOLD & PIN 1234 ====================
let holdRaf = null;
let holdStart = 0;

function resetHoldProgress() {
  cancelAnimationFrame(holdRaf);
  holdRaf = null;
  el.caretakerLockBtn.classList.remove("holding");
  el.caretakerLockLabel.textContent = "Caretaker";
  el.lockProgressArc.style.strokeDashoffset = "94.25";
}

function startHold(e) {
  e.preventDefault();
  if (holdRaf) return;
  holdStart = performance.now();
  el.caretakerLockBtn.classList.add("holding");

  const tick = (now) => {
    const elapsed = now - holdStart;
    const progress = Math.min(1, elapsed / HOLD_DURATION_MS);
    el.lockProgressArc.style.strokeDashoffset = String(94.25 * (1 - progress));
    const secsLeft = Math.ceil((HOLD_DURATION_MS - elapsed) / 1000);
    el.caretakerLockLabel.textContent = progress < 1 ? `Hold ${secsLeft}s` : "Unlock";

    if (progress >= 1) {
      resetHoldProgress();
      openPinModal();
      return;
    }
    holdRaf = requestAnimationFrame(tick);
  };
  holdRaf = requestAnimationFrame(tick);
}

function openPinModal() {
  recognizer.stop();
  stopSpeaking();
  state.pinEntry = "";
  updatePinDots();
  el.pinError.classList.add("hidden");
  el.pinModal.classList.remove("hidden");
}

function closePinModal() {
  el.pinModal.classList.add("hidden");
  state.pinEntry = "";
}

function updatePinDots() {
  const dots = el.pinDots.querySelectorAll(".pin-dot");
  dots.forEach((dot, idx) => {
    dot.classList.toggle("filled", idx < state.pinEntry.length);
  });
}

function handlePinDigit(digit) {
  if (state.pinEntry.length >= 4) return;
  state.pinEntry += digit;
  updatePinDots();
  el.pinError.classList.add("hidden");

  if (state.pinEntry.length === 4) {
    if (state.pinEntry === CARETAKER_PIN) {
      vibrate(2);
      closePinModal();
      switchMode("caretaker");
    } else {
      vibrate(3);
      el.pinError.classList.remove("hidden");
      setTimeout(() => {
        state.pinEntry = "";
        updatePinDots();
      }, 350);
    }
  }
}

// ==================== MODE SWITCHING & CARETAKER HUB ====================
function switchMode(mode) {
  state.mode = mode;
  saveMode(mode);
  recognizer.stop();
  stopSpeaking();

  const isCaretaker = mode === "caretaker";
  el.elderView.classList.toggle("hidden", isCaretaker);
  el.caretakerView.classList.toggle("hidden", !isCaretaker);

  if (isCaretaker) {
    renderCaretakerHub();
  } else {
    if (!state.pendingPrompt && !state.activeFlowCard) {
      state.lastLang = getPreferredLang();
    }
    updateTopBadges();
    if (!state.activeFlowCard) {
      setVoicePhase("idle");
    }
  }
}

function renderCaretakerHub() {
  el.elderNameInput.value = state.data.elderName || "";
  el.asrLangSelect.value = state.data.asrLang || "en-IN";
  renderPlaces();
  renderContacts();
  renderMemoryList();
  renderActiveItems();
  renderLogs();
}

function renderPlaces() {
  el.placesList.innerHTML = "";
  state.data.places.forEach((place, idx) => {
    const card = document.createElement("div");
    card.className = "hub-item";
    card.innerHTML = `
      <div class="hub-item-row">
        <input type="text" class="hub-input place-label" value="${escapeAttr(place.label)}" placeholder="Label (e.g., Home)" />
        <input type="text" class="hub-input place-short" value="${escapeAttr(place.shortName || "")}" placeholder="Area" />
      </div>
      <input type="text" class="hub-input place-address" value="${escapeAttr(place.address)}" placeholder="Full Address" />
      <div class="hub-item-row">
        <span class="hub-hint">Aliases: ${(place.aliases || []).slice(0, 4).join(", ")}</span>
        ${idx > 0 ? `<button type="button" class="hub-small-btn hub-small-btn--danger remove-place-btn">Remove</button>` : ""}
      </div>
    `;
    card.querySelector(".place-label").addEventListener("input", (e) => {
      place.label = e.target.value;
      saveData(state.data);
      refreshAllDemoControls();
    });
    card.querySelector(".place-short").addEventListener("input", (e) => {
      place.shortName = e.target.value;
      saveData(state.data);
      refreshAllDemoControls();
    });
    card.querySelector(".place-address").addEventListener("input", (e) => {
      place.address = e.target.value;
      saveData(state.data);
    });
    card.querySelector(".remove-place-btn")?.addEventListener("click", () => {
      state.data.places.splice(idx, 1);
      saveData(state.data);
      renderPlaces();
    });
    el.placesList.appendChild(card);
  });
  refreshAllDemoControls();
}

function syncContactAliases(contact) {
  const tokens = [
    ...(contact.role || "").toLowerCase().split(/\s+/),
    ...(contact.name || "").toLowerCase().split(/\s+/),
  ]
    .map((s) => s.replace(/[^a-z0-9\u0900-\u097f]/g, ""))
    .filter(Boolean);
  const roleLower = (contact.role || "").trim().toLowerCase();
  if (roleLower === "son") tokens.push("beta", "bete", "son");
  else if (roleLower === "daughter") tokens.push("beti", "daughter");
  else if (roleLower === "father" || roleLower === "dad") tokens.push("papa", "dad", "father", "pitaji");
  else if (roleLower === "mother" || roleLower === "mom") tokens.push("mummy", "mom", "mother", "maa");
  contact.aliases = [...new Set(tokens)];
}

function renderContacts() {
  el.contactsList.innerHTML = "";
  state.data.contacts.forEach((contact, idx) => {
    const card = document.createElement("div");
    card.className = "hub-item";
    card.innerHTML = `
      <div class="hub-item-row">
        <input type="text" class="hub-input contact-role" value="${escapeAttr(contact.role)}" placeholder="Relationship (Son)" />
        <input type="text" class="hub-input contact-name" value="${escapeAttr(contact.name)}" placeholder="Name" />
      </div>
      <input type="text" class="hub-input contact-phone" value="${escapeAttr(contact.phone)}" placeholder="+91 ..." />
      <div class="hub-item-row">
        <label class="hub-checkbox-label">
          <input type="checkbox" class="contact-emergency" ${contact.emergency ? "checked" : ""} />
          <span>Emergency SOS Contact</span>
        </label>
        <button type="button" class="hub-small-btn hub-small-btn--danger remove-contact-btn">Remove</button>
      </div>
    `;
    card.querySelector(".contact-role").addEventListener("input", (e) => {
      contact.role = e.target.value;
      syncContactAliases(contact);
      saveData(state.data);
      refreshAllDemoControls();
    });
    card.querySelector(".contact-name").addEventListener("input", (e) => {
      contact.name = e.target.value;
      syncContactAliases(contact);
      saveData(state.data);
      refreshAllDemoControls();
    });
    card.querySelector(".contact-phone").addEventListener("input", (e) => {
      contact.phone = e.target.value;
      saveData(state.data);
    });
    card.querySelector(".contact-emergency").addEventListener("change", (e) => {
      contact.emergency = e.target.checked;
      saveData(state.data);
    });
    card.querySelector(".remove-contact-btn").addEventListener("click", () => {
      if (state.data.contacts.length <= 1) return;
      state.data.contacts.splice(idx, 1);
      saveData(state.data);
      renderContacts();
    });
    el.contactsList.appendChild(card);
  });
  refreshAllDemoControls();
}

function renderMemoryList() {
  el.memoryList.innerHTML = "";
  state.data.memoryVault.forEach((item, idx) => {
    const card = document.createElement("div");
    card.className = "hub-item";
    card.innerHTML = `
      <input type="text" class="hub-input mem-title" value="${escapeAttr(item.title)}" placeholder="Fact Title" />
      <textarea rows="2" class="hub-input mem-answer" placeholder="Saved Answer">${escapeHtml(item.answer)}</textarea>
      <div class="hub-item-row">
        <input type="text" class="hub-input mem-tags" value="${escapeAttr((item.tags || []).join(", "))}" placeholder="Keywords (comma separated)" />
        <button type="button" class="hub-small-btn hub-small-btn--danger remove-mem-btn">Delete</button>
      </div>
    `;
    card.querySelector(".mem-title").addEventListener("input", (e) => {
      item.title = e.target.value;
      item.localizedAnswers = null;
      item.ttsAnswers = null;
      saveData(state.data);
      refreshAllDemoControls();
    });
    card.querySelector(".mem-answer").addEventListener("input", (e) => {
      item.answer = e.target.value;
      // Clear pre-baked localized & TTS overrides when caretaker edits text so spoken & displayed replies stay in sync
      item.localizedAnswers = null;
      item.ttsAnswers = null;
      saveData(state.data);
    });
    card.querySelector(".mem-tags").addEventListener("input", (e) => {
      item.tags = e.target.value
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      saveData(state.data);
    });
    card.querySelector(".remove-mem-btn").addEventListener("click", () => {
      state.data.memoryVault.splice(idx, 1);
      saveData(state.data);
      renderMemoryList();
    });
    el.memoryList.appendChild(card);
  });
  refreshAllDemoControls();
}

function renderActiveItems() {
  if (!el.activeItemsList) return;
  const items = [];
  if (state.data.activeCab) {
    items.push(`🚕 <strong>Active Cab:</strong> ${state.data.activeCab.plate} (${state.data.activeCab.eta} mins) → ${state.data.activeCab.drop}`);
  }
  (state.data.alarms || []).forEach((alarm, idx) => {
    items.push(
      `⏰ <strong>Alarm:</strong> ${alarm.displayTime} (${alarm.triggered ? "Rang" : "Active"}) <button type="button" class="hub-small-btn hub-small-btn--danger" data-del-alarm="${idx}">Delete</button>`
    );
  });

  el.activeItemsList.innerHTML = items.length
    ? items.map((html) => `<div class="hub-item">${html}</div>`).join("")
    : `<p class="hub-hint">No active alarms or rides yet.</p>`;

  el.activeItemsList.querySelectorAll("[data-del-alarm]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.getAttribute("data-del-alarm"));
      state.data.alarms.splice(idx, 1);
      saveData(state.data);
      updateTopBadges();
      renderActiveItems();
    });
  });
}

function renderLogs() {
  if (!el.activityLogList) return;
  const logs = state.data.activityLog || [];
  if (!logs.length) {
    el.activityLogList.innerHTML = `<p class="hub-hint">No activity recorded yet.</p>`;
    return;
  }
  el.activityLogList.innerHTML = logs
    .map((entry) => {
      const time = new Date(entry.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      return `
        <div class="activity-item type-${escapeAttr(entry.type)}">
          <div class="activity-meta">
            <span>${escapeHtml(entry.type.toUpperCase())} • ${escapeHtml((entry.lang || "hi").toUpperCase())}</span>
            <span>${escapeHtml(time)}</span>
          </div>
          <div><strong>${escapeHtml(entry.title)}</strong></div>
          <div>${escapeHtml(entry.detail)}</div>
        </div>
      `;
    })
    .join("");
}

function buildDynamicDemoGroups() {
  const home = getHomePlace(state.data);
  const placeLabel = (home?.label || "Home").trim() || "Home";
  const isDefaultHome = placeLabel.toLowerCase() === "home";

  const cabButtons = [
    {
      lang: "hi",
      badge: "Hindi",
      text: isDefaultHome ? "Mujhe ghar jana hai, cab book kar do" : `Mujhe ${placeLabel} jana hai, cab book kar do`,
    },
    {
      lang: "en",
      badge: "English",
      text: isDefaultHome ? "Book a cab home please" : `Book a cab to ${placeLabel} please`,
    },
    {
      lang: "hinglish",
      badge: "Hinglish",
      text: isDefaultHome ? "Book a cab to ghar please" : `Book a cab to ${placeLabel} please`,
    },
  ];

  const contacts = (state.data.contacts || []).filter((c) => (c?.name || "").trim());
  const son = contacts.find((c) => (c.role || "").trim().toLowerCase() === "son") || contacts[0] || { role: "Son", name: "Rahul" };
  const daughter = contacts.find((c) => c !== son && (c.role || "").trim().toLowerCase() === "daughter") || contacts[1];
  const extras = contacts.filter((c) => c !== son && c !== daughter).slice(0, 2);

  const sonRoleLower = (son.role || "Son").trim().toLowerCase();
  const hiRoleWord = sonRoleLower === "son" ? "bete" : sonRoleLower === "daughter" ? "beti" : sonRoleLower === "father" ? "pita" : sonRoleLower === "mother" ? "maa" : null;
  const callButtons = [
    {
      lang: "hi",
      badge: "Hindi",
      text: hiRoleWord ? `Mere ${hiRoleWord} ${son.name} ko phone lagao` : `${son.name} ko phone lagao`,
    },
    {
      lang: "en",
      badge: "English",
      text: `Call my ${sonRoleLower} ${son.name}`,
    },
  ];
  if (daughter) {
    callButtons.push({
      lang: "hinglish",
      badge: "Hinglish",
      text: `Call my ${(daughter.role || "family").trim().toLowerCase()} ${daughter.name}`,
    });
  }
  extras.forEach((c) => {
    const r = (c.role || "Contact").trim();
    callButtons.push({
      lang: "en",
      badge: r,
      text: `Call my ${r.toLowerCase()} ${c.name}`,
    });
  });

  const vault = (state.data.memoryVault || []).filter((m) => (m?.title || "").trim());
  const mem0 = vault[0];
  const mem0Title = mem0?.title?.trim() || "evening BP medicine";
  const isDefaultBp = mem0?.id === "mem-bp" && mem0Title.toLowerCase() === "evening bp medicine";
  const memoryButtons = isDefaultBp
    ? [
        { lang: "hi", badge: "Hindi", text: "Meri shaam ki BP dawai kaunsi hai?" },
        { lang: "en", badge: "English", text: "What is my evening BP medicine?" },
        { lang: "hinglish", badge: "Hinglish", text: "Meri evening BP goli kaunsi hai?" },
        { lang: "en", badge: "Person", text: `Who is ${son.name}?` },
      ]
    : [
        { lang: "en", badge: "English", text: `What is my ${mem0Title.toLowerCase()}?` },
        { lang: "hi", badge: "Hindi", text: `Meri ${mem0Title} ke baare mein batao` },
        { lang: "en", badge: "Person", text: `Who is ${son.name}?` },
        ...(vault[1]
          ? [{ lang: "en", badge: "Saved #2", text: `What is my ${vault[1].title.trim().toLowerCase()}?` }]
          : []),
      ];

  const primary = getPrimaryContact(state.data);
  const edgeButtons = [
    { lang: "hi", badge: "Missing Fact", text: "Meri car ki chabi kahan hai?" },
    { lang: "en", badge: "Med Conf", text: `umm wo... ${primary?.name || "Rahul"}...` },
    { lang: "en", badge: "Unrecognized", text: "blah blah kuch samajh nahi", label: "Unrecognized speech (1st / 2nd fail)" },
  ];

  return { cab: cabButtons, call: callButtons, memory: memoryButtons, edge: edgeButtons };
}

function renderDemoGroupButtons(targetEl) {
  const groups = buildDynamicDemoGroups();
  Object.entries(groups).forEach(([groupKey, items]) => {
    const grid = targetEl.querySelector(`[data-demo-group="${groupKey}"]`);
    if (!grid) return;
    grid.innerHTML = items
      .map(
        (item) => `
          <button type="button" class="demo-utterance-btn" data-lang="${escapeAttr(item.lang)}" data-text="${escapeAttr(item.text)}">
            <span class="badge">${escapeHtml(item.badge)}</span> ${escapeHtml(item.label || `"${item.text}"`)}
          </button>
        `
      )
      .join("");
    grid.querySelectorAll(".demo-utterance-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const text = btn.getAttribute("data-text");
        const lang = btn.getAttribute("data-lang");
        handleUtterance(text, { asrConfidence: 0.94, hintLang: lang });
      });
    });
  });
}

function refreshAllDemoControls() {
  [el.desktopDemoMount, el.hubDemoMount].forEach((mountEl) => {
    if (mountEl) renderDemoGroupButtons(mountEl);
  });
}

// ==================== DEMO CONTROLS MOUNTING ====================
function mountDemoControls(targetEl) {
  const clone = el.demoControlsTemplate.content.cloneNode(true);
  targetEl.innerHTML = "";
  targetEl.appendChild(clone);

  const noisyToggle = targetEl.querySelector(".js-noisy-toggle");
  const offlineToggle = targetEl.querySelector(".js-offline-toggle");

  noisyToggle.checked = state.noisyMode;
  offlineToggle.checked = state.offlineMode;

  noisyToggle.addEventListener("change", (e) => {
    state.noisyMode = e.target.checked;
    syncDemoToggles();
  });

  offlineToggle.addEventListener("change", (e) => {
    state.offlineMode = e.target.checked;
    updateTopBadges();
    syncDemoToggles();
  });

  // Wire static demo buttons (SOS, Alarm, Date/Time, Q&A) once and render dynamic config-driven buttons
  targetEl.querySelectorAll(".demo-btn-grid:not([data-demo-group]) .demo-utterance-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const text = btn.getAttribute("data-text");
      const lang = btn.getAttribute("data-lang");
      handleUtterance(text, { asrConfidence: 0.94, hintLang: lang });
    });
  });
  renderDemoGroupButtons(targetEl);

  const form = targetEl.querySelector(".js-custom-utterance-form");
  const input = targetEl.querySelector(".js-custom-utterance-input");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = input.value.trim();
    if (!val) return;
    input.value = "";
    handleUtterance(val, { asrConfidence: 0.94 });
  });
}

function syncDemoToggles() {
  document.querySelectorAll(".js-noisy-toggle").forEach((elToggle) => {
    elToggle.checked = state.noisyMode;
  });
  document.querySelectorAll(".js-offline-toggle").forEach((elToggle) => {
    elToggle.checked = state.offlineMode;
  });
}

// ==================== LOCAL ALARM TICKER ====================
function startAlarmTicker() {
  setInterval(() => {
    const now = new Date();
    const h = now.getHours();
    const m = now.getMinutes();
    const match = (state.data.alarms || []).find((a) => !a.triggered && a.hour24 === h && a.minute === m);
    if (!match) return;

    match.triggered = true;
    saveData(state.data);
    updateTopBadges();
    renderActiveItems();

    const msg = getMessages(match.lang || state.lastLang);
    const tts = getTtsMessages(match.lang || state.lastLang);
    playChime("alarm");
    vibrate(2);

    if (state.mode === "elder") {
      renderFlowOverlay(`
        <div class="flow-header">
          <span class="flow-badge">⏰ Alarm Ringing</span>
          <h2 class="flow-title">${match.displayTime}</h2>
          <p class="flow-subtitle">${msg.alarmRinging(match.spokenPhrase)}</p>
        </div>
        <button type="button" class="giant-btn giant-btn--primary" id="stopAlarmBtn">Stop Alarm</button>
      `);
      document.getElementById("stopAlarmBtn")?.addEventListener("click", () => {
        stopSpeaking();
        clearFlowOverlay();
        setVoicePhase("idle");
      });
      speakText(tts.alarmRinging(match.ttsPhrase || match.spokenPhrase), match.lang || state.lastLang, {
        offline: state.offlineMode,
        aiMode: getActiveAiMode(),
      });
    }
  }, 5000);
}

// ==================== UTILITIES ====================
function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/"/g, "&quot;");
}

let localDownloadAutoSwitch = false;
let badgePollTimer = null;

function syncSettingsModeUI() {
  const cloudReady = Boolean(engineCapabilities.cloud_ready);
  const localReady = Boolean(engineCapabilities.local_models_ready);
  const dl = engineCapabilities.local_download || { status: "not_downloaded", step: "", progress: 0, error: "" };
  const isDownloading = dl.status === "downloading" || dl.status === "warming";

  if (!localReady && state.data.aiHostingMode === "local") {
    state.data.aiHostingMode = "cloud";
    saveData(state.data);
  }
  if (localDownloadAutoSwitch && localReady && engineCapabilities.warmed) {
    localDownloadAutoSwitch = false;
    state.data.aiHostingMode = "local";
    saveData(state.data);
    addActivityLog(state.data, {
      type: "system",
      title: "Local AI models downloaded & activated",
      detail: "Faster-Whisper, Piper EN/HI & Qwen2.5-1.5B are ready offline.",
      lang: state.lastLang,
    });
    renderLogs();
  }

  const activeMode = getActiveAiMode();

  if (el.aiModeCloudRadio) {
    el.aiModeCloudRadio.disabled = false;
    el.aiModeCloudRadio.checked = activeMode === "cloud";
  }
  if (el.aiModeLocalRadio) {
    el.aiModeLocalRadio.disabled = !localReady;
    el.aiModeLocalRadio.checked = activeMode === "local";
  }

  if (el.aiModeCloudCard) {
    el.aiModeCloudCard.classList.remove("mode-option-card--disabled");
    el.aiModeCloudCard.classList.toggle("mode-option-card--selected", activeMode === "cloud");
    el.aiModeCloudCard.setAttribute("aria-disabled", "false");
  }
  if (el.aiModeLocalCard) {
    el.aiModeLocalCard.classList.toggle("mode-option-card--disabled", !localReady);
    el.aiModeLocalCard.classList.toggle("mode-option-card--selected", activeMode === "local");
  }

  if (el.aiModeCloudBadge) {
    if (cloudReady) {
      el.aiModeCloudBadge.textContent = activeMode === "cloud" ? "Sarvam AI • Active" : "Sarvam AI • Ready";
      el.aiModeCloudBadge.className = `mode-badge ${activeMode === "cloud" ? "mode-badge--active" : "mode-badge--soon"}`;
    } else {
      el.aiModeCloudBadge.textContent = "API Key Needed";
      el.aiModeCloudBadge.className = "mode-badge mode-badge--soon";
    }
  }
  if (el.cloudShowcaseNotice) {
    el.cloudShowcaseNotice.textContent = cloudReady
      ? `🟢 Sarvam AI configured on server (${engineCapabilities.cloud_stt_engine} + ${engineCapabilities.cloud_tts_engine} + ${engineCapabilities.cloud_llm_engine}).`
      : "⚠️ Cloud API key is not configured on this server. Add SARVAM_API_KEY in .env, or click Download Local Models below to run offline.";
  }

  if (el.aiModeLocalBadge) {
    if (isDownloading) {
      el.aiModeLocalBadge.textContent = dl.status === "warming" ? "Warming Up..." : `Downloading ${dl.progress || 0}%`;
      el.aiModeLocalBadge.className = "mode-badge mode-badge--soon";
    } else if (localReady && engineCapabilities.warmed) {
      el.aiModeLocalBadge.textContent = activeMode === "local" ? "Active • Free" : "Ready • Free";
      el.aiModeLocalBadge.className = `mode-badge ${activeMode === "local" ? "mode-badge--active" : "mode-badge--soon"}`;
    } else if (localReady) {
      el.aiModeLocalBadge.textContent = "Warming Up...";
      el.aiModeLocalBadge.className = "mode-badge mode-badge--soon";
    } else {
      el.aiModeLocalBadge.textContent = "Not Downloaded";
      el.aiModeLocalBadge.className = "mode-badge mode-badge--soon";
    }
  }

  if (el.downloadLocalModelsBtn) {
    el.downloadLocalModelsBtn.classList.toggle("hidden", localReady);
    el.downloadLocalModelsBtn.disabled = isDownloading;
    el.downloadLocalModelsBtn.textContent = isDownloading
      ? `⏳ ${dl.step || "Downloading local models..."}`
      : dl.status === "error"
      ? "🔄 Retry Download Local Models (~1.7 GB)"
      : "⬇️ Download Local Models (~1.7 GB)";
  }
  if (el.localDownloadProgressWrap) {
    el.localDownloadProgressWrap.classList.toggle("hidden", !isDownloading && dl.status !== "error");
  }
  if (el.localDownloadBar) {
    el.localDownloadBar.style.width = `${Math.max(4, Math.min(100, Number(dl.progress || 0)))}%`;
  }
  if (el.localDownloadText) {
    el.localDownloadText.textContent =
      dl.status === "error"
        ? `❌ ${dl.error || "Download failed — check internet and retry."}`
        : `${dl.step || "Preparing..."} (${dl.progress || 0}%)`;
  }

  const localLlmPart = engineCapabilities.local_llm_ready ? ` + ${engineCapabilities.llm_engine}` : "";
  const localLabel = isDownloading
    ? `⏳ ${dl.step || "Downloading models..."} (${dl.progress || 0}%)`
    : !localReady
    ? "⏳ Local models not downloaded (~1.7 GB)"
    : engineCapabilities.warmed
    ? `🟢 Local Neural Stack: ${engineCapabilities.stt_engine} + ${engineCapabilities.tts_engines.join(", ")}${localLlmPart}`
    : `🟡 Warming up Local Neural Stack (${engineCapabilities.stt_engine}${localLlmPart})...`;

  const cloudLabel = cloudReady
    ? `☁️ Sarvam Cloud Stack: ${engineCapabilities.cloud_stt_engine} + ${engineCapabilities.cloud_tts_engine} + ${engineCapabilities.cloud_llm_engine}`
    : "⚠️ Cloud Default (No API Key) — Open Caretaker → Settings → Download Local Models";

  document.querySelectorAll(".js-settings-local-status").forEach((node) => {
    node.textContent = localLabel;
  });
  document.querySelectorAll(".js-voice-engine-status").forEach((node) => {
    node.textContent = activeMode === "cloud" ? cloudLabel : localLabel;
  });
}

// ==================== INIT & EVENT LISTENERS ====================
async function updateEngineBadges() {
  const caps = await refreshEngineCapabilities();
  syncSettingsModeUI();

  if (caps.planned_languages?.length) {
    const planned = caps.planned_languages.map((p) => p.name).join(", ");
    document.querySelectorAll(".js-lang-scope-status").forEach((node) => {
      node.textContent = `Demo Languages: English & Hindi (Hinglish) • Extensible to ${planned}`;
    });
  }

  const dlStatus = caps.local_download?.status;
  const needsPoll = dlStatus === "downloading" || dlStatus === "warming" || (caps.local_models_ready && !caps.warmed);
  if (needsPoll) {
    clearTimeout(badgePollTimer);
    badgePollTimer = setTimeout(updateEngineBadges, 1500);
  }
}

function init() {
  state.lastLang = normalizeLang(state.data.asrLang === "auto" ? "en" : state.data.asrLang || "en");
  mountDemoControls(el.desktopDemoMount);
  mountDemoControls(el.hubDemoMount);
  updateEngineBadges();
  updateTopBadges();
  switchMode(state.mode);
  startAlarmTicker();

  // Elder Mode main canvas tap
  el.voiceCanvasBtn.addEventListener("click", () => {
    if (state.voicePhase === "thinking") {
      return;
    }
    if (state.voicePhase === "listening") {
      if (!recognizer.finishNow()) {
        recognizer.stop();
        setVoicePhase("idle");
      }
      return;
    }
    openMic();
  });

  el.cancelThinkingBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    cancelInFlightInteraction({ reopenMic: false });
  });

  el.retryThinkingBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    cancelInFlightInteraction({ reopenMic: true });
  });

  // Solid red SOS button (no confirmation)
  el.sosBtn.addEventListener("click", () => {
    executeSosFlow(state.lastLang, "SOS Button");
  });

  // 3-second Caretaker hold
  el.caretakerLockBtn.addEventListener("pointerdown", startHold);
  el.caretakerLockBtn.addEventListener("pointerup", resetHoldProgress);
  el.caretakerLockBtn.addEventListener("pointerleave", resetHoldProgress);
  el.caretakerLockBtn.addEventListener("pointercancel", resetHoldProgress);
  el.caretakerLockBtn.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      // Keyboard accessibility fallback opens PIN prompt directly
      e.preventDefault();
      openPinModal();
    }
  });

  // PIN keypad
  el.pinModal.querySelectorAll("[data-digit]").forEach((btn) => {
    btn.addEventListener("click", () => handlePinDigit(btn.getAttribute("data-digit")));
  });
  el.pinBackspaceBtn.addEventListener("click", () => {
    state.pinEntry = state.pinEntry.slice(0, -1);
    updatePinDots();
  });
  el.pinCancelBtn.addEventListener("click", closePinModal);

  // Caretaker Hub navigation & actions
  el.exitCaretakerBtn.addEventListener("click", () => switchMode("elder"));

  document.querySelectorAll(".hub-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.getAttribute("data-tab");
      document.querySelectorAll(".hub-tab").forEach((t) => t.classList.toggle("active", t === tab));
      document.querySelectorAll(".hub-panel").forEach((p) => p.classList.toggle("hidden", p.id !== `tab-${target}`));
    });
  });

  el.elderNameInput.addEventListener("input", (e) => {
    state.data.elderName = e.target.value;
    saveData(state.data);
  });

  el.asrLangSelect.addEventListener("change", (e) => {
    state.data.asrLang = e.target.value;
    state.lastLang = getPreferredLang();
    updateTopBadges();
    saveData(state.data);
  });

  el.addPlaceBtn.addEventListener("click", () => {
    state.data.places.push({
      id: `place-${Date.now()}`,
      label: "Temple",
      shortName: "Halasuru",
      address: "Someshwara Temple, Halasuru, Bengaluru",
      aliases: ["temple", "mandir", "devasthana"],
    });
    saveData(state.data);
    renderPlaces();
  });

  el.addContactBtn.addEventListener("click", () => {
    state.data.contacts.push({
      id: `contact-${Date.now()}`,
      role: "Neighbour",
      name: "Meena Aunty",
      phone: "+91 98450 12345",
      aliases: ["neighbour", "meena", "aunty", "padosi"],
      emergency: false,
    });
    saveData(state.data);
    renderContacts();
  });

  el.addMemoryBtn.addEventListener("click", () => {
    state.data.memoryVault.push({
      id: `mem-${Date.now()}`,
      title: "Morning walk time",
      answer: "6:30 AM in Cubbon Park with Ramesh uncle",
      tags: ["walk", "morning", "subah", "park", "ramesh"],
    });
    saveData(state.data);
    renderMemoryList();
  });

  el.clearLogsBtn.addEventListener("click", () => {
    state.data.activityLog = [];
    saveData(state.data);
    renderLogs();
  });

  el.resetDemoBtn.addEventListener("click", () => {
    state.data = resetData();
    renderCaretakerHub();
    updateTopBadges();
  });

  let saveFeedbackTimer = null;
  const saveCaretakerChanges = (statusNode) => {
    (state.data.contacts || []).forEach(syncContactAliases);
    (state.data.memoryVault || []).forEach((item) => {
      if (!item.localizedAnswers && item.ttsAnswers) {
        item.ttsAnswers = null;
      }
    });
    state.pendingPrompt = null;
    state.lastLang = getPreferredLang();
    saveData(state.data);
    refreshAllDemoControls();
    updateTopBadges();
    addActivityLog(state.data, {
      type: "system",
      title: "Caretaker profile & memory saved",
      detail: "Updated contacts, places, and Memory Vault synced for subsequent questions.",
      lang: state.lastLang,
    });
    renderLogs();
    if (statusNode) {
      clearTimeout(saveFeedbackTimer);
      statusNode.textContent = "✓ Saved & synced! Next questions will use your updates.";
      statusNode.classList.remove("hidden");
      saveFeedbackTimer = setTimeout(() => {
        statusNode.classList.add("hidden");
      }, 3500);
    }
  };

  el.saveProfileBtn?.addEventListener("click", () => saveCaretakerChanges(el.profileSaveStatus));
  el.saveMemoryBtn?.addEventListener("click", () => saveCaretakerChanges(el.memorySaveStatus));

  const onAiHostingModeChange = (mode) => {
    if (mode === "local" && !engineCapabilities.local_models_ready) return;
    state.data.aiHostingMode = mode === "local" ? "local" : "cloud";
    saveData(state.data);
    syncSettingsModeUI();
    addActivityLog(state.data, {
      type: "system",
      title: state.data.aiHostingMode === "cloud" ? "Switched to Cloud Hosted AI" : "Switched to On-Device Local AI",
      detail:
        state.data.aiHostingMode === "cloud"
          ? engineCapabilities.cloud_ready
            ? "Using Sarvam Saaras v4 STT, Bulbul v4-Flash TTS & Sarvam-105B LLM."
            : "Cloud Hosted selected (configure SARVAM_API_KEY in .env or download local models)."
          : "Using local Faster-Whisper, Piper VITS & Qwen2.5-1.5B-Instruct.",
      lang: state.lastLang,
    });
    renderLogs();
  };
  el.aiModeLocalRadio?.addEventListener("change", () => onAiHostingModeChange("local"));
  el.aiModeCloudRadio?.addEventListener("change", () => onAiHostingModeChange("cloud"));

  el.downloadLocalModelsBtn?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    localDownloadAutoSwitch = true;
    try {
      const res = await fetch(apiUrl("/api/models/download"), { method: "POST" });
      if (res.ok) {
        const json = await res.json();
        if (json?.local_download) {
          engineCapabilities.local_download = json.local_download;
        }
      }
    } catch {
      // Poll health cleanly below
    }
    syncSettingsModeUI();
    updateEngineBadges();
  });

  // Desktop collapsible drawer
  el.toggleDrawerBtn.addEventListener("click", () => {
    const isCollapsed = el.drawerBody.classList.toggle("hidden");
    el.desktopDemoDrawer.classList.toggle("collapsed", isCollapsed);
    el.toggleDrawerBtn.setAttribute("aria-expanded", String(!isCollapsed));
    el.drawerChevron.textContent = isCollapsed ? "▸" : "▾";
  });

  // Browser online/offline listeners
  window.addEventListener("offline", () => {
    state.offlineMode = true;
    updateTopBadges();
    syncDemoToggles();
  });
  window.addEventListener("online", () => {
    state.offlineMode = false;
    updateTopBadges();
    syncDemoToggles();
  });
}

init();
