#!/usr/bin/env python3
"""
SaathiVoice HTTP server.
Serves the mobile-first web app on port 3000 plus local open-source
Faster-Whisper STT (/api/stt) and Indic VITS/Piper TTS (/api/tts) endpoints.
Starts cleanly with zero secret keys and graceful browser fallback.
"""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import threading

from voice_engine import MODELS_DIR, engine

ROOT_DIR = Path(__file__).resolve().parent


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
            self._send_json(
                200,
                {
                    "status": "ok",
                    "app": "SaathiVoice",
                    "mode": "keyless-local",
                    **caps,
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

        if self.path == "/api/tts":
            try:
                data = json.loads(body.decode("utf-8"))
                text = data.get("text", "")
                lang = data.get("lang", "hi")
                speed = float(data.get("speed", 0.85))
                wav_bytes = engine.synthesize_wav(text=text, lang=lang, speed=speed)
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
                result = engine.transcribe_audio(body, mime_type=mime_type, lang_hint=lang_hint)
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
    if caps["tts_ready"] and len(caps["tts_engines"]) >= 2 and (MODELS_DIR / "whisper").exists():
        return
    try:
        from setup_models import ensure_models
        threading.Thread(target=lambda: _safe_ensure_models(ensure_models), daemon=True).start()
    except Exception as exc:
        print(f"[SaathiVoice] Model auto-download skipped: {exc}")


def _safe_ensure_models(ensure_fn):
    try:
        ensure_fn(MODELS_DIR)
    except Exception as exc:
        print(f"[SaathiVoice] Background model download warning: {exc}")


def main():
    port = int(os.environ.get("PORT", "3000"))
    _bootstrap_models_in_background()
    caps = engine.capabilities()
    server = ThreadingHTTPServer(("0.0.0.0", port), SaathiHandler)
    print(f"SaathiVoice running on http://0.0.0.0:{port} (STT={caps['stt_engine']}, TTS={caps['tts_engines']})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down SaathiVoice server.")
        server.server_close()


if __name__ == "__main__":
    main()
