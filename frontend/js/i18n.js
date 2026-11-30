export const TTS_LANG_MAP = {
  hi: "hi-IN",
  hinglish: "hi-IN",
  en: "en-IN",
};

// Extensible language catalog: add new active language packs here in future.
export const LANGUAGE_CATALOG = {
  active: [
    { code: "en", label: "English (India)", nativeLabel: "English" },
    { code: "hi", label: "Hindi", nativeLabel: "हिन्दी" },
    { code: "hinglish", label: "Hinglish (Code-Mixed)", nativeLabel: "Hinglish" },
  ],
  extensible: [
    { code: "kn", label: "Kannada", nativeLabel: "ಕನ್ನಡ" },
    { code: "ta", label: "Tamil", nativeLabel: "தமிழ்" },
    { code: "mr", label: "Marathi", nativeLabel: "मराठी" },
    { code: "te", label: "Telugu", nativeLabel: "తెలుగు" },
  ],
};

// Transliterate known English demo names into Devanagari so Piper hi_IN speaks smoothly.
const DEVANAGARI_NAMES = {
  indiranagar: "इंदिरानगर",
  home: "घर",
  rahul: "राहुल",
  priya: "प्रिया",
  "dr. sharma": "डॉक्टर शर्मा",
  "dr sharma": "डॉक्टर शर्मा",
  sharma: "शर्मा",
};

function toHindiSpokenName(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return DEVANAGARI_NAMES[raw.toLowerCase()] || raw;
}

export function normalizeLang(lang) {
  if (!lang || lang === "auto") return "en";
  const lower = lang.toLowerCase();
  if (lower === "hinglish") return "hinglish";
  const base = lower.split("-")[0];
  if (base === "hi") return "hi";
  return "en";
}

function formatList(names, lang, forTts = false) {
  const mapped = forTts ? names.map(toHindiSpokenName) : names;
  if (!mapped.length) return lang === "en" ? "family" : "परिवार";
  if (mapped.length === 1) return mapped[0];
  const conj = lang === "en" ? "and" : lang === "hinglish" && !forTts ? "aur" : "और";
  return `${mapped.slice(0, -1).join(", ")} ${conj} ${mapped[mapped.length - 1]}`;
}

export const LANGUAGE_PACKS = {
  hi: {
    tapToSpeak: "Tap & Speak",
    tapSub: "बोलने के लिए स्क्रीन छूएँ",
    listening: "Listening...",
    listeningSub: "आराम से बोलिए, मैं सुन रहा हूँ",
    thinking: "Thinking...",
    thinkingSub: "उत्तर खोज रहा हूँ...",
    capturingSub: "आपकी आवाज़ समझ रहा हूँ...",
    stepCaptured: "Captured",
    stepThinking: "Thinking",
    stepAnswer: "Answer",
    speaking: "Speaking...",
    youAskedLabel: "🗣️ आपने पूछा",
    speakingBadge: "🔊 उत्तर बोल रहा हूँ...",
    answeredBadge: "✓ उत्तर तैयार है",
    cabAsk: (placeShort) => `${toHindiSpokenName(placeShort)} घर के लिए कैब बुक करूँ? हाँ या ना बोलिए।`,
    cabBooked: (eta, contact) =>
      `आपकी कैब बुक हो गई है, ${eta} मिनट में आएगी। ${toHindiSpokenName(contact)} को बता दिया है।`,
    cabCancelled: "ठीक है, कैब बुक नहीं की है।",
    calling: (name) => `${toHindiSpokenName(name)} को कॉल लगा रहा हूँ।`,
    callEnded: "कॉल समाप्त हो गया है।",
    sosSent: (names) =>
      `घबराइए मत। मैंने आपकी लाइव लोकेशन ${formatList(names, "hi", true)} को भेज दी है। वहीं रुकिए, वो कॉल करेंगे।`,
    memoryRepeatSuffix: "फिर से बताऊँ?",
    memoryMissing: (name) =>
      `यह जानकारी सेव नहीं है। क्या ${toHindiSpokenName(name)} को कॉल करूँ पूछने के लिए?`,
    alarmSet: (timePhrase) => `${timePhrase} का अलार्म सेट हो गया है।`,
    alarmRinging: (timePhrase) => `${timePhrase} का अलार्म बज रहा है।`,
    noise: "आस-पास शोर ज़्यादा है। थोड़ा पास बोलकर फिर कहिए।",
    noiseTitle: "Didn't catch that",
    confirmCall: (name) => `क्या ${toHindiSpokenName(name)} को कॉल करूँ? हाँ या ना।`,
    firstFailChoices: (name) =>
      `कैब चाहिए, ${toHindiSpokenName(name)} को कॉल करना है, या कुछ याद करना है?`,
    secondFailFallback: (name) =>
      `कोई बात नहीं, क्या मैं ${toHindiSpokenName(name)} को फ़ोन लगा दूँ?`,
    offlineCab: (name) =>
      `इंटरनेट नहीं चल रहा। कैब बुक नहीं हो सकती, पर मैं ${toHindiSpokenName(name)} को कॉल कर सकता हूँ।`,
    yesLabel: "YES",
    yesSub: "हाँ",
    noLabel: "NO",
    noSub: "नहीं",
    repeatLabel: "दोहराएँ",
    endCallLabel: "End Call",
    choiceCab: "🚕 घर के लिए कैब बुक करें",
    choiceCall: (name) => `📞 ${toHindiSpokenName(name)} को कॉल करें`,
    choiceMemory: "🧠 मेमोरी वॉल्ट",
  },
  hinglish: {
    tapToSpeak: "Tap & Speak",
    tapSub: "Tap anywhere & speak",
    listening: "Listening...",
    listeningSub: "Speak slowly, I am listening",
    thinking: "Thinking...",
    thinkingSub: "Answer dhoondh raha hoon...",
    capturingSub: "Aapki awaaz samajh raha hoon...",
    stepCaptured: "Captured",
    stepThinking: "Thinking",
    stepAnswer: "Answer",
    speaking: "Speaking...",
    youAskedLabel: "🗣️ Aapne poochha",
    speakingBadge: "🔊 Speaking answer...",
    answeredBadge: "✓ Answer ready",
    cabAsk: (placeShort) => `${placeShort} ghar ke liye cab book karoon? Haan ya Naa boliye.`,
    cabBooked: (eta, contact) =>
      `Aapki cab book ho gayi hai, ${eta} minute mein aayegi. ${contact} ko bata diya hai.`,
    cabCancelled: "Okay, cab booking cancelled.",
    calling: (name) => `${name} ko call laga raha hoon.`,
    callEnded: "Call ended.",
    sosSent: (names) =>
      `Ghabraiye mat. Maine aapki live location ${formatList(names, "hinglish")} ko bhej di hai. Wahin rukiye, woh call karenge.`,
    memoryRepeatSuffix: "Phir se bataoon?",
    memoryMissing: (name) => `Yeh jaankari save nahi hai. Kya ${name} ko call karoon poochne ke liye?`,
    alarmSet: (timePhrase) => `${timePhrase} ka alarm set ho gaya hai.`,
    alarmRinging: (timePhrase) => `${timePhrase} alarm is ringing.`,
    noise: "Aas-paas shor zyada hai. Thoda paas bolkar phir kahiye.",
    noiseTitle: "Didn't catch that",
    confirmCall: (name) => `Kya ${name} ko call karoon? Haan ya Naa.`,
    firstFailChoices: (name) => `Cab chahiye, ${name} ko call karna hai, ya kuch yaad karna hai?`,
    secondFailFallback: (name) => `Koi baat nahi, kya main ${name} ko phone laga doon?`,
    offlineCab: (name) =>
      `Internet nahi chal raha. Cab book nahi ho sakti, par main ${name} ko call kar sakta hoon.`,
    yesLabel: "YES",
    yesSub: "Haan",
    noLabel: "NO",
    noSub: "Naa",
    repeatLabel: "Repeat",
    endCallLabel: "End Call",
    choiceCab: "🚕 Book Cab Home",
    choiceCall: (name) => `📞 Call ${name}`,
    choiceMemory: "🧠 Memory Vault",
  },
  en: {
    tapToSpeak: "Tap & Speak",
    tapSub: "Tap anywhere & speak slowly",
    listening: "Listening...",
    listeningSub: "Take your time, I am listening",
    thinking: "Thinking...",
    thinkingSub: "Finding your answer...",
    capturingSub: "Processing your speech...",
    stepCaptured: "Captured",
    stepThinking: "Thinking",
    stepAnswer: "Answer",
    speaking: "Speaking...",
    youAskedLabel: "🗣️ You asked",
    speakingBadge: "🔊 Speaking answer...",
    answeredBadge: "✓ Answered",
    cabAsk: (placeShort) => `Book a cab to ${placeShort} home? Please say Yes or No.`,
    cabBooked: (eta, contact) =>
      `Your cab is booked and will arrive in ${eta} minutes. I have notified ${contact}.`,
    cabCancelled: "Okay, I cancelled the cab booking.",
    calling: (name) => `Calling ${name} now.`,
    callEnded: "Call ended.",
    sosSent: (names) =>
      `Do not worry. I have sent your live location to ${formatList(names, "en")}. Stay right there, they will call you.`,
    memoryRepeatSuffix: "Shall I repeat that?",
    memoryMissing: (name) => `This detail is not saved yet. Should I call ${name} to ask?`,
    alarmSet: (timePhrase) => `Your alarm for ${timePhrase} is set.`,
    alarmRinging: (timePhrase) => `Your ${timePhrase} alarm is ringing.`,
    noise: "There is too much background noise. Please speak a bit closer and try again.",
    noiseTitle: "Didn't catch that",
    confirmCall: (name) => `Should I call ${name}? Yes or No.`,
    firstFailChoices: (name) => `Do you want a cab, to call ${name}, or remember something?`,
    secondFailFallback: (name) => `No worries, shall I call ${name} for you?`,
    offlineCab: (name) => `There is no internet right now. I cannot book a cab, but I can call ${name}.`,
    yesLabel: "YES",
    yesSub: "Yes",
    noLabel: "NO",
    noSub: "No",
    repeatLabel: "Repeat",
    endCallLabel: "End Call",
    choiceCab: "🚕 Book Cab Home",
    choiceCall: (name) => `📞 Call ${name}`,
    choiceMemory: "🧠 Memory Vault",
  },
};

export function getMessages(langInput) {
  const lang = normalizeLang(langInput);
  return LANGUAGE_PACKS[lang] || LANGUAGE_PACKS.hi;
}

/**
 * Spoken strings tailored for natural local Piper TTS pronunciation:
 * Hindi & Hinglish use pure Devanagari so Piper hi_IN pronounces names/loanwords cleanly.
 */
export function getTtsMessages(langInput) {
  const lang = normalizeLang(langInput);
  if (lang === "hinglish") {
    return LANGUAGE_PACKS.hi;
  }
  return getMessages(lang);
}
