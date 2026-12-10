from __future__ import annotations

import base64
import binascii
import json
import logging
import os
import tempfile
import threading
import wave
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional
from uuid import uuid4

import ctranslate2
import numpy as np
import torch
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, PlainTextResponse, Response
from starlette.concurrency import run_in_threadpool
from torchaudio.functional import resample
from whisperx.audio import SAMPLE_RATE


MODEL_ID = os.getenv("WHISPERX_MODEL", "large-v3")
HOST = os.getenv("TOMORI_STT_HOST", os.getenv("TOMORI_TRANSCRIPTION_HOST", "127.0.0.1"))
PORT = int(os.getenv("TOMORI_STT_PORT", os.getenv("TOMORI_TRANSCRIPTION_PORT", "8021")))
DEVICE_SETTING = os.getenv("WHISPERX_DEVICE")
COMPUTE_TYPE_SETTING = os.getenv("WHISPERX_COMPUTE_TYPE")
# Whisper runs on CTranslate2, which can use the GPU even when the installed torch is CPU-only.
DEVICE = DEVICE_SETTING or ("cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu")
COMPUTE_TYPE = ""
TORCH_DEVICE = ""
BATCH_SIZE = int(os.getenv("WHISPERX_BATCH_SIZE", "16"))
ENABLE_ALIGNMENT = os.getenv("WHISPERX_ENABLE_ALIGNMENT", "0") == "1"
REALTIME_SAMPLE_RATE = 24_000
PCM_SAMPLE_BYTES = 2
PCM16_SCALE = 32768.0
MAX_BUFFER_SECONDS = 120
MAX_BUFFER_BYTES = MAX_BUFFER_SECONDS * REALTIME_SAMPLE_RATE * PCM_SAMPLE_BYTES

model = None
model_lock = threading.Lock()
alignment_models = {}


def load_pipeline(device: str):
  global COMPUTE_TYPE, TORCH_DEVICE

  import whisperx

  COMPUTE_TYPE = COMPUTE_TYPE_SETTING or ("float16" if device == "cuda" else "int8")
  # Pyannote VAD and the alignment models run on torch, so they follow torch's CUDA support, not Whisper's.
  TORCH_DEVICE = "cuda" if device == "cuda" and torch.cuda.is_available() else "cpu"
  if TORCH_DEVICE == device:
    return whisperx.load_model(MODEL_ID, device, compute_type=COMPUTE_TYPE)

  # whisperx would otherwise place the VAD on cuda, which a CPU-only torch cannot do.
  from whisperx.vads import Pyannote

  vad_model = Pyannote(torch.device(TORCH_DEVICE), vad_onset=0.500, vad_offset=0.363)
  return whisperx.load_model(MODEL_ID, device, compute_type=COMPUTE_TYPE, vad_model=vad_model)


def probe_gpu_encoder(pipeline) -> None:
  # CTranslate2 loads cuBLAS only on the first encode, and a failure there leaves later requests hanging.
  n_mels = pipeline.model.feat_kwargs.get("feature_size") or 80
  pipeline.model.encode(np.zeros((n_mels, 3000), dtype=np.float32))


def load_model() -> None:
  global model, DEVICE

  pipeline = load_pipeline(DEVICE)
  if DEVICE == "cuda":
    try:
      probe_gpu_encoder(pipeline)
    except RuntimeError as exc:
      if DEVICE_SETTING:
        raise RuntimeError(
          f"WHISPERX_DEVICE=cuda, but CTranslate2 cannot run on the GPU ({exc}). Install the CUDA 12 "
          "cuBLAS and cuDNN libraries, or set WHISPERX_DEVICE=cpu."
        ) from exc
      print(
        f"[WhisperX] GPU found but unusable ({exc}); using CPU. Install the CUDA 12 cuBLAS and cuDNN "
        "libraries for GPU transcription."
      )
      del pipeline
      DEVICE = "cpu"
      pipeline = load_pipeline(DEVICE)
  model = pipeline


@asynccontextmanager
async def lifespan(_app: FastAPI):
  load_model()
  yield


app = FastAPI(title="TomoriBot WhisperX STT Server", lifespan=lifespan)


@app.get("/health")
def health() -> dict[str, object]:
  return {
    "status": "ok" if model is not None else "loading",
    "model": MODEL_ID,
    "device": DEVICE,
    "compute_type": COMPUTE_TYPE,
    "batch_size": BATCH_SIZE,
    "vad_device": TORCH_DEVICE,
  }


@app.get("/v1/models")
def list_models() -> dict[str, object]:
  return {
    "object": "list",
    "data": [
      {
        "id": MODEL_ID,
        "object": "model",
        "owned_by": "local-whisperx",
      }
    ],
  }


def segment_text(result: dict[str, object]) -> str:
  segments = result.get("segments")
  if not isinstance(segments, list):
    return ""

  parts = []
  for segment in segments:
    if isinstance(segment, dict):
      text = segment.get("text")
      if isinstance(text, str) and text.strip():
        parts.append(text.strip())
  return " ".join(parts).strip()


def maybe_align(result: dict[str, object], audio: object) -> dict[str, object]:
  if not ENABLE_ALIGNMENT:
    return result

  import whisperx

  language_code = result.get("language")
  if not isinstance(language_code, str) or not language_code:
    return result

  if language_code not in alignment_models:
    alignment_models[language_code] = whisperx.load_align_model(language_code=language_code, device=TORCH_DEVICE)

  align_model, metadata = alignment_models[language_code]
  segments = result.get("segments", [])
  return whisperx.align(segments, align_model, metadata, audio, TORCH_DEVICE, return_char_alignments=False)


def transcribe_audio(audio: np.ndarray, language: Optional[str], rate: int = SAMPLE_RATE) -> dict[str, object]:
  if model is None:
    raise HTTPException(status_code=503, detail="Model is still loading.")

  if rate != SAMPLE_RATE:
    audio = resample(torch.from_numpy(audio), rate, SAMPLE_RATE).numpy()

  with model_lock:
    if language and language.strip():
      try:
        result = model.transcribe(audio, batch_size=BATCH_SIZE, language=language.strip())
      except TypeError:
        result = model.transcribe(audio, batch_size=BATCH_SIZE)
    else:
      result = model.transcribe(audio, batch_size=BATCH_SIZE)

    return maybe_align(result, audio)


def file_decode_rate(path: str) -> int:
  # Decode equivalent PCM16 WAV uploads at their native rate so both routes use the same resampler.
  try:
    with wave.open(path, "rb") as wav:
      if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) == (1, PCM_SAMPLE_BYTES, REALTIME_SAMPLE_RATE):
        return REALTIME_SAMPLE_RATE
  except (EOFError, wave.Error):
    pass
  return SAMPLE_RATE


def transcribe_file(path: str, language: Optional[str]) -> dict[str, object]:
  import whisperx

  rate = file_decode_rate(path)
  return transcribe_audio(whisperx.load_audio(path, sr=rate), language, rate)


def transcribe_pcm(pcm: bytearray, language: Optional[str]) -> str:
  audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / PCM16_SCALE
  return segment_text(transcribe_audio(audio, language, REALTIME_SAMPLE_RATE))


@app.post("/v1/audio/transcriptions")
async def create_transcription(
  file: UploadFile = File(...),
  model_name: str = Form(alias="model", default=MODEL_ID),
  response_format: str = Form(default="json"),
  language: Optional[str] = Form(default=None),
) -> Response:
  if model_name and model_name != MODEL_ID:
    raise HTTPException(status_code=400, detail=f"Only model '{MODEL_ID}' is loaded.")

  suffix = Path(file.filename or "audio.wav").suffix or ".wav"
  with tempfile.TemporaryDirectory(prefix="tomori-whisperx-") as temp_dir:
    audio_path = Path(temp_dir) / f"input{suffix}"
    audio_path.write_bytes(await file.read())

    result = await run_in_threadpool(transcribe_file, str(audio_path), language)
    text = segment_text(result)

    if response_format == "text":
      return PlainTextResponse(text)

    return JSONResponse(
      {
        "text": text,
        "language": result.get("language"),
        "segments": result.get("segments", []),
      }
    )


def realtime_language(session: object) -> Optional[str]:
  match session:
    case {
      "type": "transcription",
      "audio": {"input": {
        "format": {"type": "audio/pcm", "rate": int(rate)},
        "transcription": {"model": model_name} as transcription,
        "turn_detection": None,
      }},
    } if rate == REALTIME_SAMPLE_RATE:
      if model_name != MODEL_ID:
        raise ValueError(f"Only model '{MODEL_ID}' is loaded.")
      language = transcription.get("language")
      if language is not None and (not isinstance(language, str) or not language.isascii()):
        raise ValueError("Transcription language must be an ASCII string.")
      return language
    case _:
      raise ValueError("Expected a transcription session with 24 kHz PCM and manual commits.")


def append_pcm(buffer: bytearray, encoded_audio: object) -> None:
  if not isinstance(encoded_audio, str):
    raise ValueError("Audio must be base64-encoded PCM16.")
  remaining = MAX_BUFFER_BYTES - len(buffer)
  if len(encoded_audio) > (remaining + 2) // 3 * 4:
    raise ValueError(f"Audio buffer exceeds {MAX_BUFFER_SECONDS} seconds.")
  try:
    pcm = base64.b64decode(encoded_audio, validate=True)
  except (binascii.Error, ValueError) as exc:
    raise ValueError("Audio must be base64-encoded PCM16.") from exc
  if len(pcm) % PCM_SAMPLE_BYTES:
    raise ValueError("Audio must contain whole PCM16 samples.")
  if len(pcm) > remaining:
    raise ValueError(f"Audio buffer exceeds {MAX_BUFFER_SECONDS} seconds.")
  buffer.extend(pcm)


async def send_realtime_error(websocket: WebSocket, message: str, error_type: str = "invalid_request_error") -> None:
  await websocket.send_json({"type": "error", "error": {"type": error_type, "message": message}})


@app.websocket("/v1/realtime")
async def realtime_transcription(websocket: WebSocket) -> None:
  await websocket.accept()
  try:
    if websocket.query_params.get("intent") != "transcription":
      await send_realtime_error(websocket, "Expected intent=transcription.")
      await websocket.close(code=1008)
      return

    transcription = {"model": MODEL_ID}
    session = {
      "id": f"sess_{uuid4().hex}",
      "type": "transcription",
      "audio": {"input": {
        "format": {"type": "audio/pcm", "rate": REALTIME_SAMPLE_RATE},
        "transcription": transcription,
        "turn_detection": None,
      }},
    }
    await websocket.send_json({"type": "session.created", "session": session})
    buffer = bytearray()
    language = None

    while True:
      message = await websocket.receive()
      if message["type"] == "websocket.disconnect":
        return
      try:
        event = json.loads(message.get("text") or "")
      except (ValueError, RecursionError):
        await send_realtime_error(websocket, "Expected a JSON event.")
        continue

      try:
        match event:
          case {"type": "session.update", "session": settings}:
            language = realtime_language(settings)
            if language is None:
              transcription.pop("language", None)
            else:
              transcription["language"] = language
            await websocket.send_json({"type": "session.updated", "session": session})
          case {"type": "input_audio_buffer.append", "audio": audio}:
            append_pcm(buffer, audio)
          case {"type": "input_audio_buffer.commit"}:
            if not buffer:
              raise ValueError("Cannot commit an empty audio buffer.")
            item_id = f"item_{uuid4().hex}"
            await websocket.send_json({"type": "input_audio_buffer.committed", "item_id": item_id})
            try:
              transcript = await run_in_threadpool(transcribe_pcm, buffer, language)
            except Exception:
              logging.getLogger("uvicorn.error").exception("Realtime transcription failed")
              await send_realtime_error(websocket, "Transcription failed.", "server_error")
              continue
            finally:
              buffer = bytearray()
            await websocket.send_json({
              "type": "conversation.item.input_audio_transcription.completed",
              "item_id": item_id,
              "content_index": 0,
              "transcript": transcript,
            })
          case _:
            raise ValueError("Unknown or malformed event.")
      except ValueError as exc:
        await send_realtime_error(websocket, str(exc))
  except WebSocketDisconnect:
    return


if __name__ == "__main__":
  uvicorn.run(app, host=HOST, port=PORT)
