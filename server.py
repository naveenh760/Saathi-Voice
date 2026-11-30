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

ROOT_DIR = Path(__file__).resolve().parent
try:
    from dotenv import load_dotenv
    load_dotenv(ROOT_DIR / ".env")
except ImportError:
    pass

from llm_router import llm_router
from tools.registry import TOOL_SCHEMAS
from voice_engine import MODELS_DIR, engine

_MODELS_WARMED = threading.Event()


class SaathiHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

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

        if self.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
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
                mode = (data.get("mode") or os.environ.get("SAATHIVOICE_DEFAULT_AI_MODE", "local")).strip().lower()
                result = llm_router.route_and_execute(utterance=utterance, context=context, lang=lang, mode=mode)
                if result is None:
                    self._send_json(503, {"error": "Local LLM model not available; use deterministic NLU fallback"})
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
                mode = (data.get("mode") or os.environ.get("SAATHIVOICE_DEFAULT_AI_MODE", "local")).strip().lower()
                wav_bytes = engine.synthesize_wav(text=text, lang=lang, speed=speed, mode=mode)
                if not wav_bytes:
                    self._send_json(503, {"error": "Local TTS model not available; use browser fallback"})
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
                mode = (self.headers.get("X-AI-Mode") or os.environ.get("SAATHIVOICE_DEFAULT_AI_MODE", "local")).strip().lower()
                raw_keyterms = self.headers.get("X-Keyterms", "")
                keyterms = [k.strip() for k in raw_keyterms.split(",") if k.strip()] if raw_keyterms else None
                result = engine.transcribe_audio(
                    body, mime_type=mime_type, lang_hint=lang_hint, mode=mode, keyterms=keyterms
                )
                if result is None:
                    self._send_json(503, {"error": "Local STT model not available; use browser fallback"})
                    return
                self._send_json(200, result)
            except Exception as exc:
                self._send_json(500, {"error": f"STT transcription failed: {exc}"})
            return

        self._send_json(404, {"error": "Not found"})

    def log_message(self, format, *args):
        sys.stdout.write(f"[SaathiVoice] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()


def _bootstrap_models_in_background():
    if os.environ.get("SAATHIVOICE_AUTO_DOWNLOAD", "1") != "1":
        return
    caps = engine.capabilities()
    llm_caps = llm_router.capabilities()
    if caps["tts_ready"] and len(caps["tts_engines"]) >= 2 and (MODELS_DIR / "whisper").exists() and llm_caps["llm_ready"]:
        return
    try:
        from setup_models import ensure_models
        threading.Thread(target=lambda: _safe_ensure_models(ensure_models), daemon=True).start()
    except Exception as exc:
        print(f"[SaathiVoice] Model auto-download skipped: {exc}")


def _safe_ensure_models(ensure_fn):
    try:
        ensure_fn(MODELS_DIR)
        _preload_all_engines()
    except Exception as exc:
        print(f"[SaathiVoice] Background model download warning: {exc}")


def _preload_all_engines():
    t0 = time.time()
    engine.preload()
    llm_router.preload()
    _MODELS_WARMED.set()
    print(f"[SaathiVoice] Models warmed and ready in {time.time() - t0:.2f}s")


def main():
    port = int(os.environ.get("PORT", "3000"))
    _bootstrap_models_in_background()
    threading.Thread(target=_preload_all_engines, daemon=True).start()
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
