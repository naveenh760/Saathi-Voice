const MODE_KEY = "saathivoice_mode";
const DATA_KEY = "saathivoice_data_v4";

export function createDefaultData() {
  return {
    elderName: "Dadaji",
    asrLang: "en-IN",
    aiHostingMode: "local",
    places: [
      {
        id: "place-home",
        label: "Home",
        shortName: "Indiranagar",
        address: "42, 4th Cross, Indiranagar, Bengaluru",
        aliases: ["home", "ghar", "indiranagar", "घर", "इंदिरानगर"],
      },
    ],
    contacts: [
      {
        id: "contact-son",
        role: "Son",
        name: "Rahul",
        phone: "+91 98765 43210",
        aliases: ["beta", "bete", "son", "rahul", "बेटा", "बेटे", "राहुल"],
        emergency: true,
      },
      {
        id: "contact-daughter",
        role: "Daughter",
        name: "Priya",
        phone: "+91 98765 11223",
        aliases: ["beti", "daughter", "priya", "बेटी", "प्रिया"],
        emergency: true,
      },
      {
        id: "contact-doctor",
        role: "Doctor",
        name: "Dr. Sharma",
        phone: "+91 98111 22334",
        aliases: ["doctor", "daktar", "sharma", "dr sharma", "डॉक्टर", "शर्मा"],
        emergency: false,
      },
    ],
    memoryVault: [
      {
        id: "mem-bp",
        title: "Evening BP medicine",
        answer: "Telma 40, small white tablet at 8 PM after dinner",
        localizedAnswers: {
          hi: "टेलमा 40, छोटी सफ़ेद गोली, रात 8 बजे खाने के बाद।",
          hinglish: "Telma 40, chhoti safed goli, raat 8 baje khane ke baad.",
          en: "Telma 40, small white tablet at 8 PM after dinner.",
        },
        ttsAnswers: {
          hi: "टेलमा 40, छोटी सफ़ेद गोली, रात 8 बजे खाने के बाद।",
          hinglish: "टेलमा 40, छोटी सफ़ेद गोली, रात 8 बजे खाने के बाद।",
          en: "Telma 40, small white tablet at 8 PM after dinner.",
        },
        tags: [
          "evening", "bp", "blood", "pressure", "medicine", "med", "tablet", "pill",
          "dawai", "dava", "goli", "shaam", "raat", "telma",
          "दवा", "दवाई", "गोली", "शाम", "रात", "बीपी", "टेलमा",
        ],
      },
      {
        id: "mem-keys",
        title: "Spare keys",
        answer: "Top blue drawer next to TV",
        localizedAnswers: {
          hi: "टीवी के पास वाले ऊपर के नीले ड्रॉअर में रखी हैं।",
          hinglish: "TV ke paas wale top blue drawer mein rakhi hain.",
          en: "Top blue drawer next to TV.",
        },
        ttsAnswers: {
          hi: "टीवी के पास वाले ऊपर के नीले ड्रॉअर में रखी हैं।",
          hinglish: "टीवी के पास वाले ऊपर के नीले ड्रॉअर में रखी हैं।",
          en: "Top blue drawer next to TV.",
        },
        tags: [
          "spare", "key", "keys", "chabi", "chaabi", "chabiyan", "drawer", "tv",
          "चाबी", "चाभी", "टीवी",
        ],
      },
      {
        id: "mem-visitor",
        title: "Today's visitor",
        answer: "Priya at 7 PM",
        localizedAnswers: {
          hi: "आज शाम 7 बजे प्रिया आने वाली है।",
          hinglish: "Aaj shaam 7 baje Priya aane wali hai.",
          en: "Priya is visiting today at 7 PM.",
        },
        ttsAnswers: {
          hi: "आज शाम 7 बजे प्रिया आने वाली है।",
          hinglish: "आज शाम 7 बजे प्रिया आने वाली है।",
          en: "Priya is visiting today at 7 PM.",
        },
        tags: [
          "today", "visitor", "guest", "visit", "coming", "priya", "aaj", "kaun",
          "aane", "aayegi", "aayega", "आज", "कौन", "मेहमान", "आने", "प्रिया",
        ],
      },
    ],
    alarms: [],
    activeCab: null,
    activityLog: [
      {
        id: "log-init",
        timestamp: new Date().toISOString(),
        type: "system",
        title: "Caretaker setup loaded (English & Hindi active)",
        detail: "Home (Indiranagar), Rahul, Priya, Dr. Sharma & 3 Memory Vault items cached offline.",
        lang: "en",
      },
    ],
  };
}

export function loadMode() {
  try {
    const mode = localStorage.getItem(MODE_KEY);
    return mode === "caretaker" ? "caretaker" : "elder";
  } catch {
    return "elder";
  }
}

export function saveMode(mode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadData() {
  try {
    const raw = localStorage.getItem(DATA_KEY);
    if (!raw) {
      const defaults = createDefaultData();
      saveData(defaults);
      return defaults;
    }
    const parsed = JSON.parse(raw);
    const defaults = createDefaultData();
    const loadedVault = Array.isArray(parsed.memoryVault) ? parsed.memoryVault : defaults.memoryVault;
    const syncedVault = loadedVault.map((item) => {
      if (!item || typeof item !== "object") return item;
      // Ensure edited Memory Vault items never speak stale hardcoded ttsAnswers
      if (!item.localizedAnswers && item.ttsAnswers) {
        return { ...item, ttsAnswers: null };
      }
      return item;
    });
    return {
      ...defaults,
      ...parsed,
      places: Array.isArray(parsed.places) && parsed.places.length ? parsed.places : defaults.places,
      contacts: Array.isArray(parsed.contacts) && parsed.contacts.length ? parsed.contacts : defaults.contacts,
      memoryVault: syncedVault,
      alarms: Array.isArray(parsed.alarms) ? parsed.alarms : [],
      activityLog: Array.isArray(parsed.activityLog) ? parsed.activityLog : [],
    };
  } catch {
    return createDefaultData();
  }
}

export function saveData(data) {
  try {
    localStorage.setItem(DATA_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

export function resetData() {
  const defaults = createDefaultData();
  saveData(defaults);
  return defaults;
}

export function addActivityLog(data, entry) {
  const next = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    type: entry.type || "voice",
    title: entry.title || "Voice interaction",
    detail: entry.detail || "",
    lang: entry.lang || "hi",
  };
  data.activityLog = [next, ...(data.activityLog || [])].slice(0, 80);
  saveData(data);
  return next;
}

export function getPrimaryContact(data) {
  const emergency = (data.contacts || []).filter((c) => c.emergency);
  return emergency[0] || (data.contacts || [])[0] || { name: "Rahul", role: "Son", phone: "+91 98765 43210" };
}

export function getEmergencyContacts(data) {
  const emergency = (data.contacts || []).filter((c) => c.emergency);
  if (emergency.length) return emergency;
  return (data.contacts || []).slice(0, 2);
}

export function getHomePlace(data) {
  return (data.places || []).find((p) => p.label.toLowerCase() === "home") || (data.places || [])[0] || {
    label: "Home",
    shortName: "Indiranagar",
    address: "42, 4th Cross, Indiranagar, Bengaluru",
  };
}
