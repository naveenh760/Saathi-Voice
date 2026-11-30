import { getHomePlace, getPrimaryContact } from "./store.js";

const FILLER_REGEX = /\b(umm+|uh+|ah+|er+|hmm+|matlab|actually|like|woh|wo|kya kehte hain|haan ji|arre)\b/gi;

// Extensible language detector rules: active demo supports English & Hindi (plus Hinglish).
const LANGUAGE_DETECTORS = {
  hi: [
    "mujhe", "ghar", "jana", "hai", "kar", "karo", "mere", "bete", "beta", "beti",
    "lagao", "main", "rasta", "bhool", "gaya", "gayi", "hoon", "meri", "shaam",
    "dawai", "kaunsi", "chabi", "kahan", "baje", "haan", "naa", "nahi", "kya",
    "kaun", "goli", "raat", "subah", "aaj", "ki", "ka", "ke", "ko", "mein",
  ],
  en: [
    "book", "cab", "taxi", "call", "help", "lost", "alarm", "set", "evening",
    "medicine", "tablet", "keys", "spare", "visitor", "today", "please", "home",
    "son", "daughter", "doctor", "yes", "no", "where", "who", "what", "my", "the",
  ],
};

export function detectLanguage(text, preferredAsrLang = "auto", hintLang = null) {
  if (hintLang) {
    if (hintLang === "hinglish") return "hinglish";
    const baseHint = hintLang.split("-")[0].toLowerCase();
    if (baseHint === "en" || baseHint === "hi") return baseHint;
  }
  const raw = (text || "").trim();

  // Devanagari script -> Hindi
  if (/[\u0900-\u097F]/.test(raw)) {
    return "hi";
  }

  const tokens = tokenize(raw);
  let hiScore = 0;
  let enScore = 0;

  for (const t of tokens) {
    if (LANGUAGE_DETECTORS.hi.includes(t)) hiScore += 2;
    if (LANGUAGE_DETECTORS.en.includes(t)) enScore += 1;
  }

  if (hiScore > 0 && enScore >= 2 && !tokens.some((t) => ["mujhe", "hoon", "kaunsi", "rasta", "lagao"].includes(t))) {
    if (preferredAsrLang && preferredAsrLang.startsWith("en") && hiScore < 4) {
      return "en";
    }
    return "hinglish";
  }
  if (preferredAsrLang && preferredAsrLang.startsWith("en")) {
    return hiScore >= 4 && hiScore > enScore * 2 ? "hi" : "en";
  }
  if (hiScore >= 2) return "hi";
  if (enScore > 0) return "en";

  if (preferredAsrLang && preferredAsrLang.startsWith("hi")) return "hi";
  return "en";
}

export function cleanUtterance(text) {
  return (text || "")
    .replace(/\.\.\./g, " ")
    .replace(FILLER_REGEX, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(text) {
  return (text || "")
    .toLowerCase()
    .replace(/[?.!,;:"'()।]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export function parseYesNo(text) {
  const tokens = tokenize(cleanUtterance(text));
  const yesWords = new Set([
    "yes", "yeah", "yep", "ok", "okay", "sure", "haan", "ha", "hanji", "ji",
    "theek", "book", "karo", "हाँ", "हां", "जी", "ठीक",
  ]);
  const noWords = new Set([
    "no", "nope", "cancel", "naa", "na", "nahi", "mat", "नहीं", "ना", "मत",
  ]);

  if (tokens.some((t) => noWords.has(t))) return "NO";
  if (tokens.some((t) => yesWords.has(t))) return "YES";
  return null;
}

export function parseThreeChoice(text) {
  const tokens = tokenize(cleanUtterance(text));
  if (tokens.some((t) => ["cab", "taxi", "auto", "home", "ghar", "one", "1", "कैब", "घर"].includes(t))) {
    return "CAB";
  }
  if (tokens.some((t) => ["call", "phone", "rahul", "son", "beta", "bete", "two", "2", "कॉल", "फोन", "फ़ोन", "राहुल"].includes(t))) {
    return "CALL";
  }
  if (tokens.some((t) => ["memory", "yaad", "remember", "dawai", "medicine", "key", "keys", "three", "3", "दवा", "दवाई", "गोली", "चाबी"].includes(t))) {
    return "MEMORY";
  }
  return null;
}

function parseTimeExpression(text, lang) {
  const lower = text.toLowerCase();
  const numMatch = lower.match(/\b(\d{1,2})(?::(\d{2}))?\b/);
  if (!numMatch) return null;

  let hour = parseInt(numMatch[1], 10);
  const minute = numMatch[2] ? parseInt(numMatch[2], 10) : 0;
  if (hour > 23 || minute > 59) return null;

  const isEvening = /(pm|shaam|evening|raat|night|शाम|रात)/.test(lower);
  const isMorning = /(am|subah|morning|सुबह)/.test(lower);

  if (isEvening && hour < 12) hour += 12;
  if (isMorning && hour === 12) hour = 0;

  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  const ampm = hour >= 12 ? "PM" : "AM";
  const minStr = minute > 0 ? `:${String(minute).padStart(2, "0")}` : "";

  let spokenPhrase = `${displayHour}${minStr} ${ampm}`;
  let ttsPhrase = spokenPhrase;
  if (lang === "hinglish") {
    const period = hour >= 19 ? "Raat" : hour >= 16 ? "Shaam" : hour >= 12 ? "Dopahar" : "Subah";
    const ttsPeriod = hour >= 19 ? "रात" : hour >= 16 ? "शाम" : hour >= 12 ? "दोपहर" : "सुबह";
    spokenPhrase = `${period} ${displayHour}${minStr} baje`;
    ttsPhrase = `${ttsPeriod} ${displayHour}${minStr} बजे`;
  } else if (lang === "hi") {
    const ttsPeriod = hour >= 19 ? "रात" : hour >= 16 ? "शाम" : hour >= 12 ? "दोपहर" : "सुबह";
    spokenPhrase = `${ttsPeriod} ${displayHour}${minStr} बजे`;
    ttsPhrase = spokenPhrase;
  }

  return {
    hour24: hour,
    minute,
    displayTime: `${displayHour}:${String(minute).padStart(2, "0")} ${ampm}`,
    spokenPhrase,
    ttsPhrase,
  };
}

function findMatchedContact(tokens, data) {
  let best = null;
  let bestScore = 0;

  for (const contact of data.contacts || []) {
    const candidates = [
      ...(contact.aliases || []),
      ...(contact.name || "").toLowerCase().split(/\s+/),
      (contact.role || "").toLowerCase(),
    ].filter(Boolean);

    let score = 0;
    for (const token of tokens) {
      if (candidates.includes(token)) {
        score += 2;
      } else if (candidates.some((c) => c.length > 3 && (token.startsWith(c) || c.startsWith(token)))) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = contact;
    }
  }
  return bestScore > 0 ? { contact: best, score: bestScore } : null;
}

const CONTRADICTING_NOUNS = [
  "car", "gaadi", "bike", "scooter", "chashma", "glasses", "spectacles",
  "wallet", "purse", "batua", "passport", "umbrella", "chhata", "lunch", "breakfast",
  "कार", "गाड़ी", "चश्मा", "बटुआ",
];

function findMatchedMemory(tokens, rawLower, data) {
  let best = null;
  let bestScore = 0;

  for (const item of data.memoryVault || []) {
    const pool = new Set([
      ...tokenize(item.title || ""),
      ...tokenize(item.answer || ""),
      ...((item.tags || []).map((t) => t.toLowerCase())),
    ]);

    let score = 0;
    for (const t of tokens) {
      if (pool.has(t)) score += 2;
      else if ([...pool].some((p) => p.length >= 4 && (t.startsWith(p) || p.startsWith(t)))) score += 1;
    }

    const hasMismatchingObject = CONTRADICTING_NOUNS.some((noun) => rawLower.includes(noun) && !pool.has(noun));
    if (hasMismatchingObject) {
      score = 0;
    }

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return bestScore >= 2 ? { item: best, score: bestScore } : null;
}

export function classifyIntent(rawText, data, options = {}) {
  const { asrConfidence = 0.92, forceNoisy = false, hintLang = null } = options;
  const lang = detectLanguage(rawText, data.asrLang, hintLang);
  const cleaned = cleanUtterance(rawText);
  const tokens = tokenize(cleaned);
  const lower = cleaned.toLowerCase();

  if (forceNoisy || asrConfidence < 0.45 || tokens.length === 0) {
    return {
      intent: "NOISE",
      confidence: "low",
      lang,
      cleaned,
    };
  }

  // 1. SOS / Lost / Emergency
  const sosTriggers = [
    "sos", "help", "emergency", "bachao", "lost", "bhool", "rasta", "madat",
    "danger", "pain", "fell", "मदद", "बचाओ", "रास्ता", "भूल", "खो",
  ];
  if (tokens.some((t) => sosTriggers.includes(t)) || /rasta bhool|am lost|रास्ता भूल/.test(lower)) {
    return {
      intent: "SOS",
      confidence: "high",
      lang,
      cleaned,
    };
  }

  // 2. Book Cab Home
  const homePlace = getHomePlace(data);
  const placeAliases = new Set([
    ...(homePlace.aliases || []),
    ...tokenize(homePlace.shortName || ""),
    ...tokenize(homePlace.label || ""),
  ]);
  const hasPlace = tokens.some((t) => placeAliases.has(t));
  const cabTriggers = ["cab", "taxi", "auto", "uber", "ola", "book", "ride", "कैब", "टैक्सी", "बुक"];
  const travelTriggers = ["jana", "go", "जाना"];
  const hasCabWord = tokens.some((t) => cabTriggers.includes(t));
  const hasTravelWord = tokens.some((t) => travelTriggers.includes(t));

  if (hasCabWord || (hasPlace && hasTravelWord)) {
    return {
      intent: "BOOK_CAB",
      confidence: hasPlace || hasCabWord ? "high" : "medium",
      place: homePlace,
      lang,
      cleaned,
    };
  }

  // 3. Alarm / Everyday Action
  const alarmTriggers = ["alarm", "reminder", "wake", "jagao", "utha", "अलार्म", "अलाम"];
  const hasAlarmWord = tokens.some((t) => alarmTriggers.includes(t));
  const parsedTime = parseTimeExpression(cleaned, lang);
  if (hasAlarmWord || (parsedTime && /(baje|set|laga|बजे|लगा|सेट)/.test(lower))) {
    return {
      intent: "SET_ALARM",
      confidence: "high",
      time: parsedTime || {
        hour24: 18,
        minute: 0,
        displayTime: "6:00 PM",
        spokenPhrase: lang === "en" ? "6 PM" : lang === "hinglish" ? "Shaam 6 baje" : "शाम 6 बजे",
        ttsPhrase: lang === "en" ? "6 PM" : "शाम 6 बजे",
      },
      lang,
      cleaned,
    };
  }

  // 4. Call by Relationship / Contact  — offline fallback only.
  //    When the LLM is online it handles all intent-routing including info questions.
  //    Here we only do two things deterministically:
  //      a) Explicit call verbs  → CALL_CONTACT (high)
  //      b) Very short 1-2 token utterance matching a contact name → CALL_CONTACT (medium, asks confirmation)
  //    Everything else (who-is, what-are-my-children, family, etc.) falls through
  //    to UNRECOGNIZED so the server-side LLM agent handles it.
  const callTriggers = ["call", "phone", "ring", "dial", "lagao", "laga", "कॉल", "फोन", "फ़ोन", "लगाओ", "मिलाओ"];
  const hasCallVerb = tokens.some((t) => callTriggers.includes(t));

  const contactMatch = findMatchedContact(tokens, data);

  if (contactMatch && hasCallVerb) {
    return {
      intent: "CALL_CONTACT",
      confidence: "high",
      contact: contactMatch.contact,
      lang,
      cleaned,
    };
  }

  if (contactMatch && !hasCallVerb && tokens.length <= 2) {
    return {
      intent: "CALL_CONTACT",
      confidence: "medium",
      contact: contactMatch.contact,
      lang,
      cleaned,
    };
  }

  if (hasCallVerb && !contactMatch) {
    return {
      intent: "CALL_CONTACT",
      confidence: "medium",
      contact: getPrimaryContact(data),
      lang,
      cleaned,
    };
  }

  // 5. Date / Time fallback (used when offline)
  if (/(today'?s date|what date|what day|what time|tareekh|kitne baje|आज की तारीख|तारीख|समय)/.test(lower)) {
    const now = new Date();
    const dateStr = now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const timeStr = now.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    return {
      intent: "GENERAL_ANSWER",
      confidence: "high",
      title: "Today's Date & Time",
      answer: lang === "hi" ? `आज ${dateStr} है और समय ${timeStr} है।` : `Today is ${dateStr}, and the time is ${timeStr}.`,
      lang,
      cleaned,
    };
  }

  // 6. Memory Vault Recall
  const memoryMatch = findMatchedMemory(tokens, lower, data);
  if (memoryMatch) {
    return {
      intent: "MEMORY_RECALL",
      confidence: "high",
      memoryItem: memoryMatch.item,
      lang,
      cleaned,
    };
  }

  const questionWords = [
    "kaunsi", "kahan", "kaha", "kaun", "kab", "what", "where", "who", "when", "which",
    "yaad", "medicine", "dawai", "goli", "tablet", "chabi", "key", "keys", "visitor", "car",
    "कौनसी", "कहाँ", "कौन", "कब", "दवा", "दवाई", "गोली", "चाबी", "कार",
  ];
  if (tokens.some((t) => questionWords.includes(t))) {
    return {
      intent: "MEMORY_MISSING",
      confidence: "high",
      lang,
      cleaned,
    };
  }

  return {
    intent: "UNRECOGNIZED",
    confidence: "low",
    lang,
    cleaned,
  };
}
