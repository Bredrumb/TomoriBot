from __future__ import annotations

import base64
import hashlib
import io
import os
import sys
import tempfile
import threading
import time
from collections import OrderedDict
from contextlib import asynccontextmanager, closing
from pathlib import Path
from typing import Optional

import soundfile as sf
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pcm_stream import PCM_STREAM_MIME, PcmStreamResponse, encode_pcm16

MODEL_ID = os.getenv("VOXCPM2_MODEL_ID", "openbmb/VoxCPM2")
DEVICE = os.getenv("VOXCPM2_DEVICE", "auto")
OPTIMIZE = os.getenv("VOXCPM2_OPTIMIZE", "1").lower() in {"1", "true", "yes", "on"}
LOAD_DENOISER = os.getenv("VOXCPM2_LOAD_DENOISER", "0").lower() in {"1", "true", "yes", "on"}
HOST = os.getenv("TOMORI_TTS_HOST", "127.0.0.1")
PORT = int(os.getenv("VOXCPM2_PORT", "8016"))
MAX_TEXT_CHARS = 2000
REFERENCE_CACHE_LIMIT = 32
# Bounds memory before decoding. TomoriBot sends 16-bit mono 22.05 kHz WAV (about 44 KB/s), so this holds
# about 237 s; lowering it below the bot's SPEECH_SAMPLE_MAX_DURATION_SECS rejects clips the bot accepted.
MAX_REF_AUDIO_BYTES = 10 * 1024 * 1024
CFG_VALUE = float(os.getenv("VOXCPM2_CFG_VALUE", "2.0"))
INFERENCE_TIMESTEPS = int(os.getenv("VOXCPM2_INFERENCE_TIMESTEPS", "10"))
MAX_LEN = int(os.getenv("VOXCPM2_MAX_LEN", "4096"))
NORMALIZE = os.getenv("VOXCPM2_NORMALIZE", "0").lower() in {"1", "true", "yes", "on"}
RETRY_BADCASE = os.getenv("VOXCPM2_RETRY_BADCASE", "1").lower() in {"1", "true", "yes", "on"}
RETRY_BADCASE_MAX_TIMES = int(os.getenv("VOXCPM2_RETRY_BADCASE_MAX_TIMES", "3"))
RETRY_BADCASE_RATIO_THRESHOLD = float(os.getenv("VOXCPM2_RETRY_BADCASE_RATIO_THRESHOLD", "6.0"))

model = None
model_lock = threading.Lock()


class SynthesizeRequest(BaseModel):
    text: str
    ref_audio: Optional[str] = None
    ref_text: Optional[str] = None
    instruct: Optional[str] = None
    language: Optional[str] = None


def log_info(message: str) -> None:
    print(f"[VoxCPM2] {message}", flush=True)


def resolve_device() -> Optional[str]:
    normalized = DEVICE.strip().lower()
    if normalized in {"", "auto"}:
        return None
    return DEVICE.strip()


def controlled_text(text: str, instruct: Optional[str]) -> str:
    control = (instruct or "").strip()
    if not control:
        return text
    if control.startswith("(") and control.endswith(")"):
        return f"{control}{text}"
    return f"({control}){text}"


def decode_ref_audio(raw_base64: str, directory: str) -> str:
    max_encoded_chars = ((MAX_REF_AUDIO_BYTES + 2) // 3) * 4
    if len(raw_base64) > max_encoded_chars:
        raise HTTPException(status_code=413, detail=f"ref_audio exceeds {MAX_REF_AUDIO_BYTES} decoded bytes.")

    try:
        audio_bytes = base64.b64decode(raw_base64, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="ref_audio must be valid base64.") from exc
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="ref_audio must not be empty.")
    if len(audio_bytes) > MAX_REF_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail=f"ref_audio exceeds {MAX_REF_AUDIO_BYTES} decoded bytes.")

    try:
        info = sf.info(io.BytesIO(audio_bytes))
    except Exception as exc:
        raise HTTPException(status_code=400, detail="ref_audio must be a readable audio container.") from exc
    if info.format.upper() != "WAV":
        raise HTTPException(status_code=400, detail="ref_audio must be a WAV container.")
    if info.frames <= 0 or info.samplerate <= 0 or info.channels <= 0:
        raise HTTPException(status_code=400, detail="ref_audio must contain a non-empty audio stream.")

    ref_path = Path(directory) / "reference.wav"
    ref_path.write_bytes(audio_bytes)
    return str(ref_path)


def require_compile_support() -> None:
    import importlib.util

    import torch

    device = resolve_device()
    if not OPTIMIZE or not torch.cuda.is_available() or (device is not None and not device.startswith("cuda")):
        return
    # Upstream optimize() only prints a stderr warning and runs eager, about 2.8x slower, when Triton is missing.
    if importlib.util.find_spec("triton") is None:
        raise RuntimeError(
            "VOXCPM2_OPTIMIZE=1 needs Triton for torch.compile. On Windows, rerun install-voxcpm2.ps1 or "
            "install triton-windows matching your torch version; set VOXCPM2_OPTIMIZE=0 to run uncompiled."
        )


def cache_reference_prompts(tts_model) -> None:
    build = tts_model.build_prompt_cache
    prompts = OrderedDict()

    def audio_digest(path):
        return hashlib.sha256(Path(path).read_bytes()).digest() if path else None

    def cached(prompt_text=None, prompt_wav_path=None, reference_wav_path=None, trim_silence_vad=False):
        reference = audio_digest(reference_wav_path)
        prompt = reference if prompt_wav_path == reference_wav_path else audio_digest(prompt_wav_path)
        key = (reference, prompt, prompt_text, trim_silence_vad)
        if key in prompts:
            prompts.move_to_end(key)
            return prompts[key]

        prepared = build(
            prompt_text=prompt_text,
            prompt_wav_path=prompt_wav_path,
            reference_wav_path=reference_wav_path,
            trim_silence_vad=trim_silence_vad,
        )
        prompts[key] = prepared
        if len(prompts) > REFERENCE_CACHE_LIMIT:
            prompts.popitem(last=False)
        return prepared

    tts_model.build_prompt_cache = cached


def load_model() -> None:
    global model
    from voxcpm import VoxCPM

    require_compile_support()
    started_at = time.perf_counter()
    log_info(
        f"Loading model_id={MODEL_ID} device={DEVICE} optimize={OPTIMIZE} denoiser={LOAD_DENOISER}"
    )
    model = VoxCPM.from_pretrained(
        MODEL_ID,
        load_denoiser=LOAD_DENOISER,
        optimize=OPTIMIZE,
        device=resolve_device(),
    )
    cache_reference_prompts(model.tts_model)
    log_info(f"Model loaded elapsed_ms={int((time.perf_counter() - started_at) * 1000)}")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    load_model()
    yield


app = FastAPI(title="TomoriBot VoxCPM2 TTS Server", lifespan=lifespan)


@app.get("/health")
def health() -> dict[str, str | bool | int | float | None]:
    sample_rate = None
    if model is not None:
        sample_rate = int(model.tts_model.sample_rate)
    return {
        "status": "ok" if model is not None else "loading",
        "model": "voxcpm2",
        "model_id": MODEL_ID,
        "device": DEVICE,
        "sample_rate": sample_rate,
        "voice_cloning": True,
        "voice_design": True,
        "controllable_cloning": True,
        "ultimate_cloning": True,
        "upstream_streaming": True,
        "tomoribot_streaming": True,
    }


@app.post("/synthesize")
def synthesize(payload: SynthesizeRequest, request: Request) -> Response:
    if model is None:
        raise HTTPException(status_code=503, detail="VoxCPM2 is still loading.")

    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="text is required.")
    if len(text) > MAX_TEXT_CHARS:
        raise HTTPException(status_code=400, detail=f"text exceeds {MAX_TEXT_CHARS} characters.")

    synthesis_text = controlled_text(text, payload.instruct)
    ref_text = payload.ref_text.strip() if payload.ref_text else ""
    has_ref_audio = bool(payload.ref_audio and payload.ref_audio.strip())
    has_instruct = bool(payload.instruct and payload.instruct.strip())

    if not has_ref_audio and not has_instruct:
        raise HTTPException(status_code=400, detail="Send ref_audio for cloning or instruct for Voice Design.")
    if ref_text and not has_ref_audio:
        raise HTTPException(status_code=400, detail="ref_text requires ref_audio.")

    def synthesis_args(temp_dir: str):
        reference_path = decode_ref_audio(payload.ref_audio, temp_dir) if has_ref_audio else None

        kwargs = {
            "text": synthesis_text,
            "cfg_value": CFG_VALUE,
            "inference_timesteps": INFERENCE_TIMESTEPS,
            "max_len": MAX_LEN,
            "normalize": NORMALIZE,
            "denoise": LOAD_DENOISER,
            "retry_badcase": RETRY_BADCASE,
            "retry_badcase_max_times": RETRY_BADCASE_MAX_TIMES,
            "retry_badcase_ratio_threshold": RETRY_BADCASE_RATIO_THRESHOLD,
        }

        mode = "voice-design" if has_instruct and not has_ref_audio else "clone"
        if reference_path:
            kwargs["reference_wav_path"] = reference_path
            mode = "controllable-clone" if has_instruct else "clone"
            if ref_text and not has_instruct:
                kwargs["prompt_wav_path"] = reference_path
                kwargs["prompt_text"] = ref_text
                mode = "ultimate-clone"

        return mode, kwargs

    if request.headers.get("accept") == PCM_STREAM_MIME:
        sample_rate = int(model.tts_model.sample_rate)

        def pcm_chunks():
            with tempfile.TemporaryDirectory(prefix="tomori-voxcpm2-") as temp_dir:
                _, kwargs = synthesis_args(temp_dir)
                # VoxCPM2 cannot retry a bad take once it has yielded part of that take.
                kwargs["retry_badcase"] = False
                with model_lock, closing(model.generate_streaming(**kwargs)) as chunks:
                    for chunk in chunks:
                        if len(chunk):
                            yield encode_pcm16(chunk, sample_rate)

        return PcmStreamResponse(pcm_chunks(), sample_rate)

    with tempfile.TemporaryDirectory(prefix="tomori-voxcpm2-") as temp_dir:
        mode, kwargs = synthesis_args(temp_dir)
        started_at = time.perf_counter()
        with model_lock:
            try:
                wav = model.generate(**kwargs)
            except Exception as exc:
                log_info(f"Synthesis failed mode={mode}: {exc}")
                raise HTTPException(status_code=500, detail=f"VoxCPM2 synthesis failed: {exc}") from exc

        buffer = io.BytesIO()
        sf.write(buffer, wav, int(model.tts_model.sample_rate), format="WAV")
        audio = buffer.getvalue()
        log_info(
            f"/synthesize completed mode={mode} text_chars={len(text)} language={payload.language or 'auto'} "
            f"elapsed_ms={int((time.perf_counter() - started_at) * 1000)}"
        )
        return Response(content=audio, media_type="audio/wav", headers={"Vary": "Accept"})


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT)
