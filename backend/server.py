#!/usr/bin/env python3
"""
SaathiVoice HTTP server.
Serves the mobile-first web app on port 3000 plus local open-source:
  - Faster-Whisper STT (/api/stt)
  - Piper VITS TTS (/api/tts)
  - Qwen2.5-1.5B-Instruct LLM Intent & Tool Router (/api/agent/route, /api/tools)
Starts cleanly with zero secret keys and graceful browser/rule fallback.
"""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import threading
import time

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent if (BACKEND_DIR.parent / "frontend").exists() else BACKEND_DIR
FRONTEND_DIR = Path(os.environ.get("SAATHIVOICE_FRONTEND_DIR", PROJECT_ROOT / "frontend"))
SERVE_FRONTEND = os.environ.get("SAATHIVOICE_SERVE_FRONTEND", "1") == "1" and FRONTEND_DIR.exists()

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

try:
    from dotenv import load_dotenv
    for env_path in (PROJECT_ROOT / ".env", BACKEND_DIR / ".env"):
        if env_path.exists():
            load_dotenv(env_path)
except ImportError:
    pass

from llm_router import llm_router
from setup_models import ensure_models, local_models_installed
from tools.registry import TOOL_SCHEMAS
from voice_engine import MODELS_DIR, engine

_MODELS_WARMED = threading.Event()
_DOWNLOAD_LOCK = threading.Lock()
_DOWNLOAD_STATE = {
    "status": "not_downloaded",  # not_downloaded | downloading | warming | ready | error
    "step": "",
    "progress": 0,
    "error": "",
}


def _get_download_state() -> dict:
    with _DOWNLOAD_LOCK:
        return dict(_DOWNLOAD_STATE)


def _set_download_state(**kwargs):
    with _DOWNLOAD_LOCK:
        _DOWNLOAD_STATE.update(kwargs)


class SaathiHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        serve_dir = FRONTEND_DIR if SERVE_FRONTEND else BACKEND_DIR
        super().__init__(*args, directory=str(serve_dir), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        cors_origin = os.environ.get("SAATHIVOICE_CORS_ORIGINS", "*").strip()
        if cors_origin:
            self.send_header("Access-Control-Allow-Origin", cors_origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Lang-Hint, X-AI-Mode, X-Keyterms")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path in ("/health", "/api/health"):
            caps = engine.capabilities()
            llm_caps = llm_router.capabilities()
            self._send_json(
                200,
                {
                    "status": "ok",
                    "app": "SaathiVoice",
                    "mode": "keyless-local",
                    "warmed": _MODELS_WARMED.is_set(),
                    "serving_frontend": SERVE_FRONTEND,
                    "local_models_ready": local_models_installed(MODELS_DIR),
                    "local_download": _get_download_state(),
                    "cloud_ready": bool(caps.get("cloud_speech_ready") and llm_caps.get("cloud_llm_ready")),
                    **caps,
                    **llm_caps,
                },
            )
            return

        if self.path == "/api/tools":
            self._send_json(
                200,
                {
                    "tools": TOOL_SCHEMAS,
                    "providers": {
                        "location": type(llm_router.executor.location).__name__,
                        "cab": type(llm_router.executor.cab).__name__,
                        "telephony": type(llm_router.executor.telephony).__name__,
                        "sos": type(llm_router.executor.sos).__name__,
                        "alarm": type(llm_router.executor.alarm).__name__,
                        "memory": type(llm_router.executor.memory).__name__,
                        "datetime": type(llm_router.executor.datetime).__name__,
                        "qa": type(llm_router.executor.qa).__name__,
                        "web_search": type(llm_router.executor.web_search).__name__,
                    },
                },
            )
            return

        if not SERVE_FRONTEND:
            if self.path == "/":
                self._send_json(200, {"service": "SaathiVoice API", "status": "ok", "health": "/api/health"})
                return
            self._send_json(404, {"error": "API-only backend mode (static frontend disabled)"})
            return

        if self.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/models/download":
            state = _start_local_model_download()
            self._send_json(202 if state["status"] in ("downloading", "warming") else 200, {"local_download": state})
            return

        content_length = int(self.headers.get("Content-Length", "0") or "0")
        if content_length <= 0 or content_length > 20 * 1024 * 1024:
            self._send_json(400, {"error": "Invalid payload size"})
            return

        body = self.rfile.read(content_length)

        if self.path == "/api/agent/route":
            try:
                data = json.loads(body.decode("utf-8"))
                utterance = data.get("utterance", "")
                lang = data.get("lang", "hi")
                context = data.get("context") or {}
                mode = (data.get("mode") or os.environ.get("SAATHIVOICE_DEFAULT_AI_MODE", "cloud")).strip().lower()
                result = llm_router.route_and_execute(utterance=utterance, context=context, lang=lang, mode=mode)
                if result is None:
                    self._send_json(503, {"error": "Selected AI model not available; use fallback or download local models"})
                    return
                self._send_json(200, result)
            except Exception as exc:
                self._send_json(500, {"error": f"LLM routing failed: {exc}"})
            return

        if self.path == "/api/tools/cab/confirm":
            try:
                data = json.loads(body.decode("utf-8"))
                place = data.get("place") or {}
                contact = data.get("contact") or {}
                origin = llm_router.executor.location.get_current_location()
                booking = llm_router.executor.cab.book_ride(origin, place, contact)
                self._send_json(200, booking)
            except Exception as exc:
                self._send_json(500, {"error": f"Cab booking failed: {exc}"})
            return

        if self.path == "/api/tts":
            try:
                data = json.loads(body.decode("utf-8"))
                text = data.get("text", "")
                lang = data.get("lang", "hi")
                speed = float(data.get("speed", 0.85))
                mode = (data.get("mode") or os.environ.get("SAATHIVOICE_DEFAULT_AI_MODE", "cloud")).strip().lower()
                wav_bytes = engine.synthesize_wav(text=text, lang=lang, speed=speed, mode=mode)
                if not wav_bytes:
                    self._send_json(503, {"error": "TTS model not available; use browser fallback"})
                    return
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(wav_bytes)))
                self.end_headers()
                self.wfile.write(wav_bytes)
            except Exception as exc:
                self._send_json(500, {"error": f"TTS synthesis failed: {exc}"})
            return

        if self.path == "/api/stt":
            try:
                mime_type = self.headers.get("Content-Type", "audio/webm")
                lang_hint = self.headers.get("X-Lang-Hint", "auto")
                mode = (self.headers.get("X-AI-Mode") or os.environ.get("SAATHIVOICE_DEFAULT_AI_MODE", "cloud")).strip().lower()
                raw_keyterms = self.headers.get("X-Keyterms", "")
                keyterms = [k.strip() for k in raw_keyterms.split(",") if k.strip()] if raw_keyterms else None
                result = engine.transcribe_audio(
                    body, mime_type=mime_type, lang_hint=lang_hint, mode=mode, keyterms=keyterms
                )
                if result is None:
                    self._send_json(503, {"error": "STT model not available; use browser fallback"})
                    return
                self._send_json(200, result)
            except Exception as exc:
                self._send_json(500, {"error": f"STT transcription failed: {exc}"})
            return

        self._send_json(404, {"error": "Not found"})

    def log_message(self, format, *args):
        sys.stdout.write(f"[SaathiVoice] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()


def _download_worker():
    try:
        ensure_models(
            MODELS_DIR,
            progress_cb=lambda step, pct: _set_download_state(status="downloading", step=step, progress=pct, error=""),
        )
        _set_download_state(status="warming", step="Loading Whisper, Piper & Qwen2.5-1.5B into memory...", progress=96, error="")
        _preload_all_engines()
        _set_download_state(status="ready", step="Local neural models ready!", progress=100, error="")
    except Exception as exc:
        print(f"[SaathiVoice] Background model download error: {exc}")
        _set_download_state(status="error", step="Download failed", error=str(exc))


def _start_local_model_download() -> dict:
    with _DOWNLOAD_LOCK:
        if local_models_installed(MODELS_DIR):
            if not _MODELS_WARMED.is_set() and _DOWNLOAD_STATE["status"] != "warming":
                _DOWNLOAD_STATE.update(status="warming", step="Warming local neural engines...", progress=96, error="")
                threading.Thread(target=_download_worker, daemon=True).start()
            elif _MODELS_WARMED.is_set():
                _DOWNLOAD_STATE.update(status="ready", step="Local neural models ready!", progress=100, error="")
            return dict(_DOWNLOAD_STATE)
        if _DOWNLOAD_STATE["status"] in ("downloading", "warming"):
            return dict(_DOWNLOAD_STATE)
        _DOWNLOAD_STATE.update(status="downloading", step="Starting download (~1.7 GB)...", progress=1, error="")
    threading.Thread(target=_download_worker, daemon=True).start()
    return _get_download_state()


def _bootstrap_models_in_background():
    if local_models_installed(MODELS_DIR):
        _set_download_state(status="warming", step="Warming local neural engines...", progress=96, error="")
        threading.Thread(target=_download_worker, daemon=True).start()
        return
    if os.environ.get("SAATHIVOICE_AUTO_DOWNLOAD", "0") == "1":
        _start_local_model_download()


def _preload_all_engines():
    t0 = time.time()
    engine.preload()
    llm_router.preload()
    _MODELS_WARMED.set()
    print(f"[SaathiVoice] Models warmed and ready in {time.time() - t0:.2f}s")


def main():
    port = int(os.environ.get("PORT", "3000"))
    _bootstrap_models_in_background()
    caps = engine.capabilities()
    llm_caps = llm_router.capabilities()
    server = ThreadingHTTPServer(("0.0.0.0", port), SaathiHandler)
    print(
        f"SaathiVoice running on http://0.0.0.0:{port} "
        f"(STT={caps['stt_engine']}, TTS={caps['tts_engines']}, LLM={llm_caps['llm_engine']})"
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down SaathiVoice server.")
        server.server_close()


if __name__ == "__main__":
    main()
