"""
Open-source local STT & TTS engine for SaathiVoice.
Currently active for demo: English & Hindi (plus Hinglish).
Extensible via LANGUAGE_REGISTRY so regional Indian languages (Kannada, Tamil,
Marathi, Telugu) can be plugged in later without changing API or frontend contracts.
"""

import io
import os
from pathlib import Path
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
        "engine": "piper-en",
        "model_path": Path("vits-piper-en_US-amy-medium") / "en_US-amy-medium.onnx",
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


class VoiceEngine:
    def __init__(self):
        self._lock = threading.Lock()
        self._whisper = None
        self._piper_voices = {}

    def capabilities(self):
        tts_langs = []
        tts_engines = []
        if PiperVoice is not None:
            for code, cfg in LANGUAGE_REGISTRY.items():
                if (MODELS_DIR / cfg["model_path"]).exists():
                    tts_langs.append(code)
                    if cfg["engine"] not in tts_engines:
                        tts_engines.append(cfg["engine"])

        whisper_dir = MODELS_DIR / "whisper"
        stt_ready = WhisperModel is not None and (
            (whisper_dir.exists() and any(whisper_dir.iterdir()))
            or os.environ.get("SAATHIVOICE_AUTO_DOWNLOAD", "1") == "1"
        )

        return {
            "stt_ready": stt_ready,
            "stt_engine": "faster-whisper-small" if stt_ready else "browser-web-speech",
            "tts_ready": len(tts_langs) > 0,
            "tts_languages": tts_langs,
            "tts_engines": tts_engines,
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
            self._whisper = WhisperModel(
                os.environ.get("SAATHIVOICE_WHISPER_MODEL", "small"),
                device="cpu",
                compute_type="int8",
                download_root=str(whisper_dir),
            )
            return self._whisper

    def synthesize_wav(self, text: str, lang: str = "hi", speed: float = 0.85):
        clean_text = (text or "").strip()
        if not clean_text:
            raise ValueError("Empty text")

        norm_lang = (lang or "hi").split("-")[0].lower()
        if norm_lang not in LANGUAGE_REGISTRY:
            norm_lang = "hi"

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

    def transcribe_audio(self, audio_bytes: bytes, mime_type: str = "audio/webm", lang_hint: str = None):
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
                "beam_size": 2,
                "vad_filter": True,
                "vad_parameters": {"min_silence_duration_ms": 1200},
                "initial_prompt": BILINGUAL_WHISPER_PROMPT,
            }
            if lang_hint and lang_hint.lower() not in ("auto", ""):
                base = lang_hint.split("-")[0].lower()
                if base in ("hi", "en"):
                    kwargs["language"] = base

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
            }
        finally:
            if tmp_path:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass


engine = VoiceEngine()
