#!/usr/bin/env python3
"""
Download open-source local STT, TTS, and lightweight LLM models for SaathiVoice:
  - faster-whisper (small, int8) for English & Hindi STT + auto language detection
  - Piper hi_IN-priyamvada-medium (Hindi) & en_US-lessac-high (English)
  - Qwen2.5-1.5B-Instruct (Q4_K_M GGUF) for local intent recognition & tool calling
"""

import os
from pathlib import Path
import tarfile
import urllib.request

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent if (BACKEND_DIR.parent / "frontend").exists() else BACKEND_DIR

PIPER_VOICES = {
    "hi": {
        "dir": "vits-piper-hi_IN-priyamvada-medium",
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-hi_IN-priyamvada-medium.tar.bz2",
    },
    "en": {
        "dir": "vits-piper-en_US-lessac-high",
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-lessac-high.tar.bz2",
    },
}

LLM_SPEC = {
    "filename": os.environ.get("SAATHIVOICE_LLM_FILE", "qwen2.5-1.5b-instruct-q4_k_m.gguf"),
    "url": "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
}


def get_models_dir() -> Path:
    return Path(os.environ.get("SAATHIVOICE_MODELS_DIR", PROJECT_ROOT / "models"))


def local_models_installed(models_dir: Path = None) -> bool:
    """Return True when Piper HI/EN, Qwen2.5-1.5B GGUF, and Faster-Whisper files exist locally."""
    models = Path(models_dir) if models_dir else get_models_dir()
    piper_ready = all(
        (models / spec["dir"]).exists() and any((models / spec["dir"]).glob("*.onnx"))
        for spec in PIPER_VOICES.values()
    )
    llm_file = models / "llm" / LLM_SPEC["filename"]
    llm_ready = llm_file.exists() and llm_file.stat().st_size > 0
    whisper_dir = models / "whisper"
    whisper_ready = whisper_dir.exists() and any(whisper_dir.iterdir())
    return piper_ready and llm_ready and whisper_ready


def download_file(url: str, dest: Path, on_progress=None):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        print(f"[skip] {dest} already exists")
        if on_progress:
            on_progress(1.0)
        return
    print(f"[download] {url} -> {dest}")
    tmp_dest = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "SaathiVoice/1.0"})
    with urllib.request.urlopen(req, timeout=300) as resp, open(tmp_dest, "wb") as out:
        total = int(resp.headers.get("Content-Length") or 0)
        downloaded = 0
        while True:
            chunk = resp.read(1024 * 512)
            if not chunk:
                break
            out.write(chunk)
            downloaded += len(chunk)
            if on_progress and total > 0:
                on_progress(min(1.0, downloaded / total))
    tmp_dest.replace(dest)
    if on_progress:
        on_progress(1.0)


def download_tar_bz2(url: str, extract_dir: Path, check_dir: Path, on_progress=None):
    if check_dir.exists() and any(check_dir.glob("*.onnx")):
        print(f"[skip] {check_dir} already exists")
        if on_progress:
            on_progress(1.0)
        return
    extract_dir.mkdir(parents=True, exist_ok=True)
    tmp_archive = extract_dir / "_tmp_model.tar.bz2"
    print(f"[download] {url}")
    req = urllib.request.Request(url, headers={"User-Agent": "SaathiVoice/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp, open(tmp_archive, "wb") as out:
        total = int(resp.headers.get("Content-Length") or 0)
        downloaded = 0
        while True:
            chunk = resp.read(1024 * 256)
            if not chunk:
                break
            out.write(chunk)
            downloaded += len(chunk)
            if on_progress and total > 0:
                on_progress(min(0.92, (downloaded / total) * 0.92))
    print(f"[extract] -> {extract_dir}")
    with tarfile.open(tmp_archive, "r:bz2") as tf:
        tf.extractall(extract_dir)
    tmp_archive.unlink(missing_ok=True)
    if on_progress:
        on_progress(1.0)


def ensure_models(models_dir: Path = None, progress_cb=None):
    models = Path(models_dir) if models_dir else get_models_dir()
    models.mkdir(parents=True, exist_ok=True)

    def _emit(step: str, pct: int):
        if progress_cb:
            progress_cb(step, max(0, min(100, int(pct))))

    # 1. Download active Hindi & English Piper VITS voices (~0-15%)
    _emit("Downloading Hindi voice (Piper VITS)...", 2)
    download_tar_bz2(
        PIPER_VOICES["hi"]["url"],
        models,
        models / PIPER_VOICES["hi"]["dir"],
        on_progress=lambda f: _emit("Downloading Hindi voice (Piper VITS)...", 2 + int(f * 6)),
    )
    _emit("Downloading English voice (Piper VITS High)...", 9)
    download_tar_bz2(
        PIPER_VOICES["en"]["url"],
        models,
        models / PIPER_VOICES["en"]["dir"],
        on_progress=lambda f: _emit("Downloading English voice (Piper VITS High)...", 9 + int(f * 10)),
    )

    # 2. Download open-weight Qwen2.5-1.5B-Instruct GGUF for local tool calling (~20-75%)
    _emit("Downloading Qwen2.5-1.5B-Instruct LLM (~1.1 GB)...", 20)
    download_file(
        LLM_SPEC["url"],
        models / "llm" / LLM_SPEC["filename"],
        on_progress=lambda f: _emit("Downloading Qwen2.5-1.5B-Instruct LLM (~1.1 GB)...", 20 + int(f * 55)),
    )

    # 3. Download & verify faster-whisper small model (~75-95%)
    _emit("Downloading Faster-Whisper STT (~240 MB)...", 76)
    try:
        from faster_whisper import WhisperModel

        whisper_dir = models / "whisper"
        whisper_dir.mkdir(parents=True, exist_ok=True)
        model_name = os.environ.get("SAATHIVOICE_WHISPER_MODEL", "small")
        print(f"[download/verify] faster-whisper {model_name} (int8)...")
        WhisperModel(model_name, device="cpu", compute_type="int8", download_root=str(whisper_dir))
        print("[ready] STT, TTS, and LLM models are ready!")
        _emit("Models downloaded — warming local engines...", 95)
    except ImportError:
        print("[warn] faster-whisper not installed in this Python environment. Install requirements.txt first.")


if __name__ == "__main__":
    ensure_models()
