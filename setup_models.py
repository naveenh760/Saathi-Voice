#!/usr/bin/env python3
"""
Download open-source local STT & TTS models for SaathiVoice (English & Hindi demo):
  - faster-whisper (small, int8) for multilingual STT + auto language detection
  - Piper hi_IN-priyamvada-medium (Hindi) & en_US-amy-medium (English)

Architecture is extensible: add additional Piper/VITS voices to MODEL_SPECS
and LANGUAGE_REGISTRY in voice_engine.py to enable regional languages later.
"""

import os
from pathlib import Path
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parent

PIPER_VOICES = {
    "hi": {
        "dir": "vits-piper-hi_IN-priyamvada-medium",
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-hi_IN-priyamvada-medium.tar.bz2",
    },
    "en": {
        "dir": "vits-piper-en_US-amy-medium",
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-amy-medium.tar.bz2",
    },
}


def get_models_dir() -> Path:
    return Path(os.environ.get("SAATHIVOICE_MODELS_DIR", ROOT / "models"))


def download_tar_bz2(url: str, extract_dir: Path, check_dir: Path):
    if check_dir.exists() and any(check_dir.glob("*.onnx")):
        print(f"[skip] {check_dir} already exists")
        return
    extract_dir.mkdir(parents=True, exist_ok=True)
    tmp_archive = extract_dir / "_tmp_model.tar.bz2"
    print(f"[download] {url}")
    req = urllib.request.Request(url, headers={"User-Agent": "SaathiVoice/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp, open(tmp_archive, "wb") as out:
        while True:
            chunk = resp.read(1024 * 256)
            if not chunk:
                break
            out.write(chunk)
    print(f"[extract] -> {extract_dir}")
    with tarfile.open(tmp_archive, "r:bz2") as tf:
        tf.extractall(extract_dir)
    tmp_archive.unlink(missing_ok=True)


def ensure_models(models_dir: Path = None):
    models = Path(models_dir) if models_dir else get_models_dir()
    models.mkdir(parents=True, exist_ok=True)

    # 1. Download active English & Hindi Piper VITS voices
    for lang, spec in PIPER_VOICES.items():
        download_tar_bz2(spec["url"], models, models / spec["dir"])

    # 2. Pre-warm faster-whisper small model
    try:
        from faster_whisper import WhisperModel

        whisper_dir = models / "whisper"
        whisper_dir.mkdir(parents=True, exist_ok=True)
        model_name = os.environ.get("SAATHIVOICE_WHISPER_MODEL", "small")
        print(f"[download/verify] faster-whisper {model_name} (int8)...")
        WhisperModel(model_name, device="cpu", compute_type="int8", download_root=str(whisper_dir))
        print("[ready] English & Hindi open-source STT/TTS models are ready!")
    except ImportError:
        print("[warn] faster-whisper not installed in this Python environment. Install requirements.txt first.")


if __name__ == "__main__":
    ensure_models()
