"""
Open-source local STT & TTS engine for SaathiVoice.
Currently active for demo: English & Hindi (plus Hinglish).
Extensible via LANGUAGE_REGISTRY so regional Indian languages (Kannada, Tamil,
Marathi, Telugu) can be plugged in later without changing API or frontend contracts.
"""

import base64
import io
import os
from pathlib import Path
import re
import tempfile
import threading
import wave

ROOT_DIR = Path(__file__).resolve().parent
MODELS_DIR = Path(os.environ.get("SAATHIVOICE_MODELS_DIR", ROOT_DIR / "models"))

try:
    from piper import PiperVoice, SynthesisConfig
except ImportError:
    PiperVoice = None
    SynthesisConfig = None

try:
    from faster_whisper import WhisperModel
except ImportError:
    WhisperModel = None

try:
    from sarvamai import SarvamAI
except ImportError:
    SarvamAI = None


# Extensible TTS language registry: add new Piper/VITS adapters here in future.
LANGUAGE_REGISTRY = {
    "hi": {
        "name": "Hindi",
        "engine": "piper-hi",
        "model_path": Path("vits-piper-hi_IN-priyamvada-medium") / "hi_IN-priyamvada-medium.onnx",
    },
    "hinglish": {
        "name": "Hinglish",
        "engine": "piper-hi",
        "model_path": Path("vits-piper-hi_IN-priyamvada-medium") / "hi_IN-priyamvada-medium.onnx",
    },
    "en": {
        "name": "English (India)",
        "engine": "piper-en-high",
        "model_path": Path("vits-piper-en_US-lessac-high") / "en_US-lessac-high.onnx",
        "fallback_path": Path("vits-piper-en_US-amy-medium") / "en_US-amy-medium.onnx",
    },
}

PLANNED_LANGUAGES = [
    {"code": "kn", "name": "Kannada", "status": "planned"},
    {"code": "ta", "name": "Tamil", "status": "planned"},
    {"code": "mr", "name": "Marathi", "status": "planned"},
    {"code": "te", "name": "Telugu", "status": "planned"},
]

BILINGUAL_WHISPER_PROMPT = (
    "नमस्ते, मुझे घर जाना है, कैब बुक कर दो, मेरे बेटे राहुल को फ़ोन लगाओ, "
    "मेरी शाम की बीपी दवाई कौनसी है, शाम 6 बजे का अलार्म लगा दो, मैं रास्ता भूल गया हूँ। "
    "Hello, book a cab home, call Rahul, help me, set an alarm."
)

ENGLISH_WHISPER_PROMPT = (
    "Who is Vikram? What is today's date? Where is my home? "
    "What is my heart tablet? Book a cab home, call my son, set an alarm."
)


class VoiceEngine:
    def __init__(self):
        self._lock = threading.Lock()
        self._transcribe_lock = threading.Lock()
        self._whisper = None
        self._piper_voices = {}
        self._sarvam_client = None
        self._sarvam_key = ""

    def _get_sarvam(self):
        api_key = os.environ.get("SARVAM_API_KEY", "").strip()
        if SarvamAI is None or not api_key:
            return None
        with self._lock:
            if self._sarvam_client is None or self._sarvam_key != api_key:
                self._sarvam_client = SarvamAI(api_subscription_key=api_key)
                self._sarvam_key = api_key
            return self._sarvam_client

    def sarvam_ready(self) -> bool:
        return SarvamAI is not None and bool(os.environ.get("SARVAM_API_KEY", "").strip())

    def capabilities(self):
        tts_langs = []
        tts_engines = []
        if PiperVoice is not None:
            for code, cfg in LANGUAGE_REGISTRY.items():
                primary = MODELS_DIR / cfg["model_path"]
                fallback = MODELS_DIR / cfg["fallback_path"] if cfg.get("fallback_path") else None
                if primary.exists() or (fallback and fallback.exists()):
                    tts_langs.append(code)
                    if cfg["engine"] not in tts_engines:
                        tts_engines.append(cfg["engine"])

        whisper_dir = MODELS_DIR / "whisper"
        local_stt_ready = WhisperModel is not None and whisper_dir.exists() and any(whisper_dir.iterdir())
        local_tts_ready = len(tts_langs) > 0
        cloud_ready = self.sarvam_ready()
        stt_model = os.environ.get("SAATHIVOICE_SARVAM_STT_MODEL", "saaras:v4")
        tts_model = os.environ.get("SAATHIVOICE_SARVAM_TTS_MODEL", "bulbul:v4-flash")

        return {
            "local_stt_ready": local_stt_ready,
            "local_tts_ready": local_tts_ready,
            "stt_ready": local_stt_ready or cloud_ready,
            "stt_engine": "faster-whisper-small" if local_stt_ready else ("sarvam-" + stt_model if cloud_ready else "not-downloaded"),
            "tts_ready": local_tts_ready or cloud_ready,
            "tts_languages": tts_langs if tts_langs else (["en", "hi", "hinglish"] if cloud_ready else []),
            "tts_engines": tts_engines,
            "cloud_speech_ready": cloud_ready,
            "cloud_stt_engine": f"sarvam-{stt_model}" if cloud_ready else None,
            "cloud_tts_engine": f"sarvam-{tts_model}" if cloud_ready else None,
            "active_languages": ["en", "hi", "hinglish"],
            "planned_languages": PLANNED_LANGUAGES,
        }

    def _get_piper(self, lang: str):
        if PiperVoice is None:
            return None
        cfg = LANGUAGE_REGISTRY.get(lang) or LANGUAGE_REGISTRY["hi"]
        engine_key = cfg["engine"]
        with self._lock:
            if engine_key in self._piper_voices:
                return self._piper_voices[engine_key]
            model_path = MODELS_DIR / cfg["model_path"]
            if not model_path.exists() and cfg.get("fallback_path"):
                model_path = MODELS_DIR / cfg["fallback_path"]
            if not model_path.exists():
                return None
            voice = PiperVoice.load(str(model_path))
            self._piper_voices[engine_key] = voice
            return voice

    def _get_whisper(self):
        if WhisperModel is None:
            return None
        with self._lock:
            if self._whisper is not None:
                return self._whisper
            whisper_dir = MODELS_DIR / "whisper"
            if (not whisper_dir.exists() or not any(whisper_dir.iterdir())) and os.environ.get("SAATHIVOICE_AUTO_DOWNLOAD", "1") != "1":
                return None
            whisper_dir.mkdir(parents=True, exist_ok=True)
            cpu_threads = min(6, max(4, os.cpu_count() or 4))
            self._whisper = WhisperModel(
                os.environ.get("SAATHIVOICE_WHISPER_MODEL", "small"),
                device="cpu",
                compute_type="int8",
                cpu_threads=cpu_threads,
                download_root=str(whisper_dir),
            )
            return self._whisper

    def preload(self):
        """Warm up Piper TTS voices and Faster-Whisper STT in the background at startup."""
        try:
            self._get_piper("en")
            self._get_piper("hi")
            self._get_whisper()
        except Exception:
            pass

    @staticmethod
    def normalize_for_tts(text: str, lang: str = "en") -> str:
        """Convert phone numbers, plates, and abbreviations into natural digit-by-digit spoken form."""
        out = (text or "").strip()

        def _speak_phone(match):
            raw = match.group(0).strip()
            has_plus = raw.startswith("+")
            digits = re.sub(r"\D", "", raw)
            if len(digits) < 7:
                return raw
            # Format 12-digit Indian (+91 + 10 digits) as 9 1, 5 digits, 5 digits for natural cadence
            if len(digits) == 12 and digits.startswith("91"):
                p1 = " ".join(digits[2:7])
                p2 = " ".join(digits[7:])
                prefix = "plus 9 1, " if has_plus else "9 1, "
                return f"{prefix}{p1}, {p2}"
            if len(digits) == 10:
                return f"{' '.join(digits[:5])}, {' '.join(digits[5:])}"
            prefix = "plus " if has_plus else ""
            return prefix + " ".join(digits)

        # Phone numbers like +91 98765 43210 or +91 8884721103 or 9876543210
        out = re.sub(r"(?<!\d)\+?\d[\d\s\-]{6,}\d(?!\d)", _speak_phone, out)
        # Vehicle plates like KA-01-AB-1234
        out = re.sub(
            r"\b([A-Z]{2})-(\d{2})-([A-Z]{1,2})-(\d{3,4})\b",
            lambda m: f"{' '.join(m.group(1))}, {' '.join(m.group(2))}, {' '.join(m.group(3))}, {' '.join(m.group(4))}",
            out,
        )
        # Other standalone 4+ digit codes (not calendar years 1900-2099)
        def _speak_code(m):
            d = m.group(0)
            if len(d) == 4 and 1900 <= int(d) <= 2099:
                return d
            return " ".join(d)

        out = re.sub(r"\b\d{4,}\b", _speak_code, out)
        # Smooth common spoken abbreviations
        out = re.sub(r"\bDr\.", "Doctor", out)
        out = re.sub(r"\bBP\b", "B P", out)
        out = re.sub(r"\bSOS\b", "S O S", out)
        return out

    def _synthesize_sarvam(self, clean_text: str, norm_lang: str, speed: float):
        client = self._get_sarvam()
        if client is None:
            return None
        tts_model = os.environ.get("SAATHIVOICE_SARVAM_TTS_MODEL", "bulbul:v4-flash")
        if tts_model == "bulbul:v3":
            speaker = "ritu" if norm_lang == "hi" else "shubh"
        else:
            speaker = (
                "roopa_hi_companion"
                if norm_lang == "hi"
                else ("sanchita_enhi_companion" if norm_lang == "hinglish" else "sanchita_en_companion")
            )
        lang_code = "hi-IN" if norm_lang == "hi" else "en-IN"
        pace = max(0.75, min(1.3, float(speed)))
        res = client.text_to_speech.convert(
            text=clean_text[:2400],
            language_code=lang_code,
            model=tts_model,
            speaker=speaker,
            pace=pace,
            enable_preprocessing=True,
            output_audio_codec="wav",
            enable_cached_responses=True,
        )
        audios = getattr(res, "audios", None) or []
        if not audios:
            return None
        return base64.b64decode(audios[0])

    def _transcribe_sarvam(self, audio_bytes: bytes, mime_type: str = "audio/webm", lang_hint: str = None, keyterms: list = None):
        client = self._get_sarvam()
        if client is None:
            return None
        stt_model = os.environ.get("SAATHIVOICE_SARVAM_STT_MODEL", "saaras:v4")
        clean_mime = (mime_type or "audio/webm").split(";")[0].strip() or "audio/webm"
        ext = "wav" if "wav" in clean_mime else ("ogg" if "ogg" in clean_mime else ("mp4" if "mp4" in clean_mime or "m4a" in clean_mime else "webm"))
        base = lang_hint.split("-")[0].lower() if lang_hint and lang_hint.lower() not in ("auto", "") else ""
        lang_code = "hi-IN" if base == "hi" else ("en-IN" if base == "en" else "unknown")
        stt_mode = "codemix" if base == "hinglish" else "transcribe"
        kwargs = {
            "file": (f"speech.{ext}", audio_bytes, clean_mime),
            "model": stt_model,
            "mode": stt_mode,
            "language_code": lang_code,
        }
        if keyterms and stt_model == "saaras:v4":
            kwargs["keyterms"] = [str(k).strip() for k in keyterms if str(k).strip()][:50]

        res = client.speech_to_text.transcribe(**kwargs)
        transcript = (getattr(res, "transcript", None) or "").strip()
        raw_lang = (getattr(res, "language_code", None) or "en-IN").lower()
        detected = "hi" if raw_lang.startswith("hi") else "en"
        prob = getattr(res, "language_probability", None)
        return {
            "transcript": transcript,
            "language": detected,
            "language_probability": round(float(prob), 3) if prob is not None else 0.95,
            "confidence": 0.94 if transcript else 0.1,
            "engine": f"sarvam-{stt_model}",
        }

    def synthesize_wav(self, text: str, lang: str = "hi", speed: float = 0.94, mode: str = "cloud"):
        clean_text = self.normalize_for_tts(text, lang=lang)
        if not clean_text:
            raise ValueError("Empty text")

        norm_lang = (lang or "hi").split("-")[0].lower()
        if norm_lang not in LANGUAGE_REGISTRY:
            norm_lang = "hi"

        if mode == "cloud":
            if not self.sarvam_ready():
                return None
            try:
                wav = self._synthesize_sarvam(clean_text, norm_lang, speed)
                if wav:
                    return wav
            except Exception as exc:
                print(f"[SaathiVoice] Sarvam TTS failed: {exc}")
                return None

        length_scale = max(0.75, min(1.45, 1.0 / max(0.55, float(speed))))
        voice = self._get_piper(norm_lang)
        if voice is None:
            return None

        syn_cfg = SynthesisConfig(length_scale=length_scale) if SynthesisConfig else None
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            if syn_cfg is not None:
                voice.synthesize_wav(clean_text, wf, syn_config=syn_cfg)
            else:
                voice.synthesize_wav(clean_text, wf)
        return buf.getvalue()

    def transcribe_audio(
        self,
        audio_bytes: bytes,
        mime_type: str = "audio/webm",
        lang_hint: str = None,
        mode: str = "cloud",
        keyterms: list = None,
    ):
        if mode == "cloud":
            if not self.sarvam_ready():
                return None
            try:
                return self._transcribe_sarvam(audio_bytes, mime_type=mime_type, lang_hint=lang_hint, keyterms=keyterms)
            except Exception as exc:
                print(f"[SaathiVoice] Sarvam STT failed: {exc}")
                return None

        model = self._get_whisper()
        if model is None:
            return None

        suffix = ".webm"
        if "wav" in mime_type:
            suffix = ".wav"
        elif "ogg" in mime_type:
            suffix = ".ogg"
        elif "mp4" in mime_type or "m4a" in mime_type:
            suffix = ".mp4"

        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
                tmp.write(audio_bytes)
                tmp_path = tmp.name

            kwargs = {
                "beam_size": 1,
                "vad_filter": False,
                "condition_on_previous_text": False,
                "without_timestamps": True,
            }
            base = lang_hint.split("-")[0].lower() if lang_hint and lang_hint.lower() not in ("auto", "") else ""
            if base in ("hi", "en"):
                kwargs["language"] = base
                kwargs["initial_prompt"] = ENGLISH_WHISPER_PROMPT if base == "en" else BILINGUAL_WHISPER_PROMPT
            else:
                kwargs["initial_prompt"] = BILINGUAL_WHISPER_PROMPT

            with self._transcribe_lock:
                segments, info = model.transcribe(tmp_path, **kwargs)
                seg_list = list(segments)
            transcript = " ".join(s.text.strip() for s in seg_list if s.text.strip()).strip()
            avg_logprob = (
                sum(getattr(s, "avg_logprob", -0.3) for s in seg_list) / len(seg_list)
                if seg_list
                else -1.5
            )
            confidence = max(0.15, min(0.99, 1.0 + avg_logprob * 0.45)) if transcript else 0.1

            detected = getattr(info, "language", "hi") or "hi"
            if detected not in ("hi", "en"):
                # Normalize Urdu/Nepali misclassifications on spoken Hindi back to Hindi
                detected = "hi" if any("\u0900" <= ch <= "\u097f" for ch in transcript) else "en"

            return {
                "transcript": transcript,
                "language": detected,
                "language_probability": round(float(getattr(info, "language_probability", 0.0)), 3),
                "confidence": round(float(confidence), 3),
                "engine": "faster-whisper-small",
            }
        finally:
            if tmp_path:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass


engine = VoiceEngine()
