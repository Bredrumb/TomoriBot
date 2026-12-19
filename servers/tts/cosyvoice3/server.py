from __future__ import annotations

import base64
import hashlib
import io
import os
import re
import sys
import tempfile
import threading
import time
from collections import OrderedDict
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import numpy as np
import soundfile as sf
import torch
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel

from routing import resolve_synthesis_mode
from reference_audio import trim_reference_audio
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pcm_stream import PCM_STREAM_MIME, PcmStreamResponse, encode_pcm16


ROOT = Path(__file__).resolve().parent
RUNTIME_DIR = ROOT / "CosyVoice"
MODEL_DIR = Path(
    os.getenv(
        "COSYVOICE3_MODEL_DIR",
        RUNTIME_DIR / "pretrained_models" / "Fun-CosyVoice3-0.5B",
    )
).resolve()
MODEL_ID = "FunAudioLLM/Fun-CosyVoice3-0.5B-2512"

HOST = os.getenv("TOMORI_TTS_HOST", "127.0.0.1")
PORT = int(os.getenv("COSYVOICE3_PORT", "8017"))
MAX_TEXT_CHARS = 2000
UPSTREAM_STREAM = os.getenv("COSYVOICE3_UPSTREAM_STREAM", "0").lower() in {"1", "true", "yes", "on"}
FP16 = os.getenv("COSYVOICE3_FP16", "0").lower() in {"1", "true", "yes", "on"}
LOAD_TRT = os.getenv("COSYVOICE3_LOAD_TRT", "0").lower() in {"1", "true", "yes", "on"}
LOAD_VLLM = os.getenv("COSYVOICE3_LOAD_VLLM", "0").lower() in {"1", "true", "yes", "on"}
SPEED = float(os.getenv("COSYVOICE3_SPEED", "1.0"))
DEFAULT_INSTRUCT = os.getenv("COSYVOICE3_DEFAULT_INSTRUCT", "").strip()
# Bounds memory before decoding. TomoriBot sends 16-bit mono 22.05 kHz WAV (about 44 KB/s), so this holds
# about 594 s; lowering it below the bot's SPEECH_SAMPLE_MAX_DURATION_SECS rejects clips the bot accepted.
MAX_REF_AUDIO_BYTES = 25 * 1024 * 1024
# The speech tokenizer's trained prompt window. A longer clip is trimmed to the leading window
# rather than refused, so the local server adapts to whatever reference the caller stored.
MAX_REF_AUDIO_SECONDS = 30.0
# Each entry holds at most about 0.5 MB of model-device tensors (30 s of prompt features), so 32 cost about 16 MB of VRAM.
REFERENCE_CACHE_LIMIT = 32
# Private upstream frontend methods; the installer's runtime pin keeps these names stable.
REFERENCE_EXTRACTORS = ("_extract_speech_feat", "_extract_speech_token", "_extract_spk_embedding")

SYSTEM_PROMPT = "You are a helpful assistant."
END_OF_PROMPT = "<|endofprompt|>"

LANGUAGE_NAMES = {
    "zh": "Chinese",
    "zh-cn": "Chinese",
    "en": "English",
    "ja": "Japanese",
    "jp": "Japanese",
    "ko": "Korean",
    "de": "German",
    "es": "Spanish",
    "fr": "French",
    "it": "Italian",
    "ru": "Russian",
}

TAG_REGEX = re.compile(r"\[([^\]\r\n]{1,40})\]")


model = None
model_lock = threading.Lock()
reference_feature_cache: OrderedDict[str, dict[str, object]] = OrderedDict()


class SynthesizeRequest(BaseModel):
    text: str
    ref_audio: str
    ref_text: Optional[str] = None
    instruct: Optional[str] = None
    language: Optional[str] = None


def log_info(message: str) -> None:
    print(f"[CosyVoice3] {message}", flush=True)


def require_installation() -> None:
    if not (RUNTIME_DIR / "cosyvoice" / "cli" / "cosyvoice.py").is_file():
        raise RuntimeError(
            f"CosyVoice runtime not found at {RUNTIME_DIR}. "
            "Run the CosyVoice 3 setup instructions first."
        )
    if not (MODEL_DIR / "cosyvoice3.yaml").is_file():
        raise RuntimeError(
            f"CosyVoice 3 checkpoint not found at {MODEL_DIR}. "
            f"Download {MODEL_ID} before starting the local server."
        )


def prepare_import_path() -> None:
    runtime = str(RUNTIME_DIR)
    matcha = str(RUNTIME_DIR / "third_party" / "Matcha-TTS")
    if runtime not in sys.path:
        sys.path.insert(0, runtime)
    if matcha not in sys.path:
        sys.path.insert(0, matcha)


def load_model() -> None:
    global model
    require_installation()
    prepare_import_path()

    from cosyvoice.cli.cosyvoice import AutoModel

    started_at = time.perf_counter()
    log_info(
        "Loading model "
        f"model_dir={MODEL_DIR} fp16={FP16} load_trt={LOAD_TRT} "
        f"load_vllm={LOAD_VLLM} upstream_stream={UPSTREAM_STREAM}"
    )
    model = AutoModel(
        model_dir=str(MODEL_DIR),
        load_trt=LOAD_TRT,
        load_vllm=LOAD_VLLM,
        fp16=FP16,
    )
    cache_reference_features(model.frontend)
    log_info(f"Model loaded in {time.perf_counter() - started_at:.2f}s")


def clone_features(value):
    if isinstance(value, tuple):
        return tuple(tensor.clone() for tensor in value)
    return value.clone()


def memoize_by_content(name: str, extract):
    def extract_cached(prompt_wav: str):
        key = hashlib.sha256(Path(prompt_wav).read_bytes()).hexdigest()
        entry = reference_feature_cache.get(key)
        if entry is None:
            entry = reference_feature_cache[key] = {}
            if len(reference_feature_cache) > REFERENCE_CACHE_LIMIT:
                reference_feature_cache.popitem(last=False)
        else:
            reference_feature_cache.move_to_end(key)
        if name not in entry:
            entry[name] = extract(prompt_wav)
        # frontend_zero_shot trims the returned length tensors in place, so callers get copies.
        return clone_features(entry[name])

    return extract_cached


def cache_reference_features(frontend) -> None:
    """Memoize the frontend's reference extractors by clip content.

    Upstream reruns all three for every text segment, and on Windows the speech tokenizer runs on CPU ONNX
    Runtime at about 1.4 s per call. Caching them separately from the prompt text keeps instruction requests,
    whose prompt changes per message, on the cached path.
    """
    for name in REFERENCE_EXTRACTORS:
        setattr(frontend, name, memoize_by_content(name, getattr(frontend, name)))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    load_model()
    yield


app = FastAPI(title="TomoriBot CosyVoice 3 TTS Server", lifespan=lifespan)


@app.get("/health")
def health() -> dict[str, object]:
    return {
        "status": "ok" if model is not None else "loading",
        "model": "Fun-CosyVoice3-0.5B-2512",
        "model_id": MODEL_ID,
        "model_dir": str(MODEL_DIR),
        "sample_rate": int(model.sample_rate) if model is not None else 24000,
        "upstream_streaming": UPSTREAM_STREAM,
        "tomoribot_streaming": UPSTREAM_STREAM and SPEED == 1.0,
        "port": PORT,
        "max_ref_audio_bytes": MAX_REF_AUDIO_BYTES,
        "ref_audio_window_seconds": MAX_REF_AUDIO_SECONDS,
        "supports_zero_shot": True,
        "supports_cross_lingual": True,
        "supports_instruct": True,
    }


def decode_reference_audio(raw_base64: str, directory: str) -> str:
    max_encoded_chars = ((MAX_REF_AUDIO_BYTES + 2) // 3) * 4
    if len(raw_base64) > max_encoded_chars:
        raise HTTPException(status_code=413, detail="ref_audio exceeds the configured size limit.")
    try:
        audio = base64.b64decode(raw_base64, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="ref_audio must be valid base64.") from exc
    if not audio:
        raise HTTPException(status_code=400, detail="ref_audio must not be empty.")
    if len(audio) > MAX_REF_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="ref_audio exceeds the configured size limit.")

    ref_path = Path(directory) / "reference.wav"
    ref_path.write_bytes(audio)
    try:
        info = sf.info(ref_path)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="ref_audio must be a readable audio container.") from exc
    if info.format not in {"WAV", "FLAC", "OGG", "AIFF"}:
        raise HTTPException(status_code=400, detail="ref_audio must use WAV, FLAC, OGG, or AIFF audio.")
    if info.frames <= 0 or info.samplerate <= 0:
        raise HTTPException(status_code=400, detail="ref_audio must contain audio frames.")
    if info.samplerate < 16000:
        raise HTTPException(status_code=400, detail="ref_audio sample rate must be at least 16000 Hz.")
    trimmed = trim_reference_audio(ref_path, MAX_REF_AUDIO_SECONDS)
    if trimmed is not None:
        before_seconds, after_seconds = trimmed
        log_info(
            f"Reference audio trimmed from {before_seconds:.2f}s to {after_seconds:.2f}s "
            f"(tokenizer window {MAX_REF_AUDIO_SECONDS:g}s)."
        )
    return str(ref_path)


def normalize_language(language: Optional[str]) -> str:
    if not language or not language.strip():
        return ""
    normalized = language.strip().lower().replace("_", "-")
    if normalized in {"auto", "automatic"}:
        return ""
    return LANGUAGE_NAMES.get(normalized, language.strip())


def prepare_script(text: str) -> str:
    # CosyVoice instructions apply to the whole request. Removing tags here avoids turning
    # positional [happy] and [sad] markers into contradictory utterance-wide directions.
    cleaned = TAG_REGEX.sub("", text)
    cleaned = re.sub(r"[ \t]+\n", "\n", cleaned)
    cleaned = re.sub(r"[^\S\n]+", " ", cleaned).strip()
    return cleaned


def build_instruct(payload: SynthesizeRequest) -> str:
    parts: list[str] = []
    language = normalize_language(payload.language)
    if language:
        parts.append(f"Speak in {language}.")

    explicit = (payload.instruct or DEFAULT_INSTRUCT).strip()
    if explicit:
        # The delimiter belongs to CosyVoice's prompt format, not the user text.
        explicit = explicit.replace(END_OF_PROMPT, " ").strip()
        parts.append(explicit)

    if not parts:
        return ""

    return f"{SYSTEM_PROMPT} {' '.join(parts)}{END_OF_PROMPT}"


def speech_array(output) -> Optional[np.ndarray]:
    speech = output.get("tts_speech")
    if speech is None:
        return None
    return speech.detach().to(dtype=torch.float32, device="cpu").numpy().reshape(-1)


def collect_audio(outputs) -> np.ndarray:
    chunks: list[np.ndarray] = []
    for output in outputs:
        array = speech_array(output)
        if array is not None:
            chunks.append(array)

    if not chunks:
        raise RuntimeError("CosyVoice returned no audio chunks.")
    return np.concatenate(chunks)


def encode_wav(audio: np.ndarray, sample_rate: int) -> bytes:
    buffer = io.BytesIO()
    sf.write(buffer, audio, sample_rate, format="WAV", subtype="PCM_16")
    return buffer.getvalue()


def iter_inference(
    *,
    text: str,
    ref_path: str,
    ref_text: str,
    instruct: str,
    stream: bool,
):
    mode = resolve_synthesis_mode(ref_text=ref_text, instruct=instruct, language="")
    if mode == "instruct2":
        return "instruct2", model.inference_instruct2(
            text,
            instruct,
            ref_path,
            stream=stream,
            speed=SPEED,
        )

    if mode == "zero_shot":
        prompt_text = f"{SYSTEM_PROMPT}{END_OF_PROMPT}{ref_text}"
        return "zero_shot", model.inference_zero_shot(
            text,
            prompt_text,
            ref_path,
            stream=stream,
            speed=SPEED,
        )

    # The current CosyVoice 3 cross-lingual path conditions on the reference
    # audio without a transcript. Keep the system prefix used by the official
    # CosyVoice 3 examples.
    cross_lingual_text = f"{SYSTEM_PROMPT}{END_OF_PROMPT}{text}"
    return "cross_lingual", model.inference_cross_lingual(
        cross_lingual_text,
        ref_path,
        stream=stream,
        speed=SPEED,
    )


@app.post("/synthesize")
def synthesize(payload: SynthesizeRequest, request: Request) -> Response:
    if model is None:
        raise HTTPException(status_code=503, detail="CosyVoice 3 is still loading.")

    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="text is required.")
    if len(text) > MAX_TEXT_CHARS:
        raise HTTPException(status_code=400, detail=f"text exceeds {MAX_TEXT_CHARS} characters.")
    if not payload.ref_audio or not payload.ref_audio.strip():
        raise HTTPException(status_code=400, detail="ref_audio is required for CosyVoice 3 voice cloning.")

    processed_text = prepare_script(text)
    if not processed_text:
        raise HTTPException(status_code=400, detail="text was empty after removing bracket tags.")

    ref_text = payload.ref_text.strip() if payload.ref_text else ""
    instruct = build_instruct(payload)
    sample_rate = int(model.sample_rate)

    if UPSTREAM_STREAM and SPEED == 1.0 and request.headers.get("accept") == PCM_STREAM_MIME:
        def pcm_chunks():
            with tempfile.TemporaryDirectory(prefix="tomori-cosyvoice3-") as temp_dir:
                ref_path = decode_reference_audio(payload.ref_audio, temp_dir)
                with model_lock:
                    _, outputs = iter_inference(
                        text=processed_text, ref_path=ref_path, ref_text=ref_text, instruct=instruct, stream=True,
                    )
                    try:
                        while True:
                            with torch.inference_mode():
                                output = next(outputs, None)
                                if output is None:
                                    return
                                audio = speech_array(output)
                            if audio is not None and audio.size:
                                yield encode_pcm16(audio, sample_rate)
                    finally:
                        # The pinned generator joins its inference thread and clears its caches only at exhaustion.
                        with torch.inference_mode():
                            for _ in outputs:
                                pass

        return PcmStreamResponse(pcm_chunks(), sample_rate)

    with tempfile.TemporaryDirectory(prefix="tomori-cosyvoice3-") as temp_dir:
        ref_path = decode_reference_audio(payload.ref_audio, temp_dir)
        started_at = time.perf_counter()

        try:
            with model_lock, torch.inference_mode():
                mode, outputs = iter_inference(
                    text=processed_text,
                    ref_path=ref_path,
                    ref_text=ref_text,
                    instruct=instruct,
                    stream=UPSTREAM_STREAM and SPEED == 1.0,
                )
                audio = collect_audio(outputs)
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"CosyVoice 3 synthesis failed: {exc}") from exc

    wav = encode_wav(audio, sample_rate)
    log_info(
        f"/synthesize mode={mode} text_chars={len(processed_text)} ref_text_chars={len(ref_text)} "
        f"instruct_chars={len(instruct)} sample_rate={sample_rate} elapsed_ms={int((time.perf_counter() - started_at) * 1000)}"
    )
    return Response(content=wav, media_type="audio/wav", headers={"Vary": "Accept"})


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT)
