import asyncio
import hashlib
import os
import runpy
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path

import numpy as np
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from huggingface_hub import hf_hub_download, snapshot_download

SAMPLE_RATE = 16000
WINDOW_SECONDS = 8
WINDOW_SAMPLES = SAMPLE_RATE * WINDOW_SECONDS
PCM_DTYPE = np.dtype("<i2")
PCM_SCALE = 32768.0
MAX_PCM_BYTES = WINDOW_SAMPLES * PCM_DTYPE.itemsize
PCM_CONTENT_TYPE = "application/octet-stream"
VOXTURN_CUTOFF = 0.8
INFERENCE_THREADS = 2
VOXTURN_SOURCE_SHA256 = "cb2c280b63e87a43336a3207496560c4e167ab01c58a4d4f6c637eab06125474"

DEFAULT_MODEL = "voxturn-v1"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8023


def load_smart_turn() -> Callable[[np.ndarray], float]:
  import onnxruntime
  from transformers import WhisperFeatureExtractor

  model_path = hf_hub_download(
    "pipecat-ai/smart-turn-v3",
    filename="smart-turn-v3.2-cpu.onnx",
    revision="f766f81d3cfdf7737ac64aad813d91bbfd56bf93",
  )
  options = onnxruntime.SessionOptions()
  options.intra_op_num_threads = INFERENCE_THREADS
  model = onnxruntime.InferenceSession(
    model_path, sess_options=options, providers=["CPUExecutionProvider"]
  )
  extract = WhisperFeatureExtractor(chunk_length=WINDOW_SECONDS)

  def score(waveform: np.ndarray) -> float:
    features = extract(
      waveform,
      sampling_rate=SAMPLE_RATE,
      max_length=WINDOW_SAMPLES,
      do_normalize=True,
      return_tensors="np",
    ).input_features
    return float(model.run(None, {"input_features": features})[0].item())

  return score


def load_voxturn() -> Callable[[np.ndarray], float]:
  try:
    import torch
  except ModuleNotFoundError as exc:
    raise RuntimeError("Install the VoxTurn CUDA dependencies or select smart-turn-v3.2.") from exc
  if not torch.cuda.is_available():
    raise RuntimeError("VoxTurn requires CUDA. Select smart-turn-v3.2 for CPU inference.")
  torch.set_num_threads(INFERENCE_THREADS)

  release_path = snapshot_download(
    "AustinXiao/voxturn",
    revision="fe3d4a319c4e74279544188bd0e8292325852dbc",
    allow_patterns=["voxturn.py", "voxturn-v1.safetensors", "questions.json", "LICENSE", "NOTICE"],
  )
  source = Path(release_path) / "voxturn.py"
  if hashlib.sha256(source.read_bytes()).hexdigest() != VOXTURN_SOURCE_SHA256:
    raise RuntimeError("VoxTurn inference source failed checksum verification.")
  voxturn = runpy.run_path(str(source))["VoxTurn"]
  model = voxturn.from_pretrained(release_path, device="cuda", fast=False)

  def score(waveform: np.ndarray) -> float:
    probability = model.predict(waveform)["eot"]["yes"]
    if probability <= VOXTURN_CUTOFF:
      return 0.5 * probability / VOXTURN_CUTOFF
    return 0.5 + 0.5 * (probability - VOXTURN_CUTOFF) / (1.0 - VOXTURN_CUTOFF)

  return score


MODEL_LOADERS = {
  "voxturn-v1": load_voxturn,
  "smart-turn-v3.2": load_smart_turn,
}


def score_pcm(predict: Callable[[np.ndarray], float], audio: bytearray) -> float:
  samples = np.frombuffer(audio, dtype=PCM_DTYPE)
  waveform = np.zeros(WINDOW_SAMPLES, dtype=np.float32)
  waveform[-samples.size:] = samples.astype(np.float32) / PCM_SCALE
  probability = predict(waveform)
  if not 0 <= probability <= 1:
    raise RuntimeError("The turn model returned an invalid probability.")
  return probability


@asynccontextmanager
async def lifespan(_app: FastAPI):
  model_name = os.getenv("TOMORI_TURN_MODEL", DEFAULT_MODEL)
  if model_name not in MODEL_LOADERS:
    raise RuntimeError(f"Set TOMORI_TURN_MODEL to one of: {', '.join(MODEL_LOADERS)}.")
  loop = asyncio.get_running_loop()
  with ThreadPoolExecutor(max_workers=1, thread_name_prefix="turn-model") as executor:
    predict = await loop.run_in_executor(executor, MODEL_LOADERS[model_name])
    await loop.run_in_executor(executor, score_pcm, predict, bytearray(MAX_PCM_BYTES))
    yield {"model_name": model_name, "predict": predict, "executor": executor}


app = FastAPI(title="TomoriBot Turn Detection", lifespan=lifespan)


@app.get("/health")
async def health(request: Request) -> dict[str, str]:
  return {"status": "ok", "model": request.state.model_name}


@app.post("/v1/turn")
async def turn(request: Request) -> dict[str, float | str]:
  content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
  if content_type != PCM_CONTENT_TYPE:
    raise HTTPException(400, f"Expected {PCM_CONTENT_TYPE}.")

  audio = bytearray()
  async for chunk in request.stream():
    if len(audio) + len(chunk) > MAX_PCM_BYTES:
      raise HTTPException(400, f"Expected at most {WINDOW_SECONDS} seconds of PCM16 audio.")
    audio.extend(chunk)
  if not audio or len(audio) % PCM_DTYPE.itemsize:
    raise HTTPException(400, "Expected a non-empty body with whole PCM16 samples.")

  probability = await asyncio.get_running_loop().run_in_executor(
    request.state.executor, score_pcm, request.state.predict, audio
  )
  return {"probability": probability, "model": request.state.model_name}


if __name__ == "__main__":
  uvicorn.run(
    app,
    host=os.getenv("TOMORI_TURN_HOST", DEFAULT_HOST),
    port=int(os.getenv("TOMORI_TURN_PORT", str(DEFAULT_PORT))),
  )
