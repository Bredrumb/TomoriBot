from __future__ import annotations

import base64
import hashlib
import os
from collections import OrderedDict
from contextlib import asynccontextmanager, nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock

import torch
import uvicorn
from soundfile import LibsndfileError
from fastapi import FastAPI, HTTPException, Request, Response
from irodori_tts.inference_runtime import (
  InferenceRuntime, RuntimeKey, SamplingRequest, default_runtime_device, download_hf_checkpoint, save_wav,
)
from irodori_tts.reference import REFERENCE_CACHE_SIZE, encode_reference_wavs, max_reference_frames
from pydantic import BaseModel, ConfigDict, Field

from cuda_graphs import replay_velocity

MODEL_ID = "Aratako/Irodori-TTS-v5-Small"


class SpeechRequest(BaseModel):
  model_config = ConfigDict(str_strip_whitespace=True)
  text: str = Field(min_length=1, max_length=2000)
  ref_audio: str | None = Field(default=None, max_length=32 * 1024 * 1024)
  instruct: str | None = None
  style_caption: str | None = None


class ReferenceLatents:
  def __init__(self):
    self.entries: OrderedDict[bytes, torch.Tensor] = OrderedDict()

  @torch.inference_mode()
  def resolve(self, audio: bytes, runtime: InferenceRuntime, sampling: SamplingRequest, wav: Path) -> torch.Tensor:
    digest = hashlib.sha256(audio).digest()
    if digest in self.entries:
      self.entries.move_to_end(digest)
      return self.entries[digest]

    try:
      wav.write_bytes(audio)
      seconds = runtime.defaults.max_ref_seconds
      latent, _ = encode_reference_wavs(
        runtime.codec, [str(wav)], normalize_db=sampling.ref_normalize_db,
        ensure_max=sampling.ref_ensure_max, max_ref_seconds=seconds,
        max_frames=max_reference_frames(seconds, runtime.codec),
      )
    finally:
      wav.unlink(missing_ok=True)
    if runtime.codec_device.type == "cuda":
      torch.cuda.empty_cache()
    self.entries[digest] = latent
    if len(self.entries) > REFERENCE_CACHE_SIZE:
      self.entries.popitem(last=False)
    return latent


@asynccontextmanager
async def lifespan(app: FastAPI):
  device = default_runtime_device()
  graphs_enabled = os.getenv("IRODORI5_CUDA_GRAPHS", "0") == "1"
  if graphs_enabled and (not device.startswith("cuda") or torch.version.cuda is None):
    raise RuntimeError("IRODORI5_CUDA_GRAPHS requires NVIDIA CUDA.")
  app.state.runtime = InferenceRuntime.from_key(RuntimeKey(
    checkpoint=str(download_hf_checkpoint(MODEL_ID)),
    model_device=device,
    codec_device=device,
    model_precision="bf16" if device.startswith("cuda") else "fp32",
  ))
  app.state.references = ReferenceLatents()
  app.state.synthesis_lock = Lock()
  app.state.graph_stream = torch.cuda.Stream(device=device) if graphs_enabled else None
  yield


app = FastAPI(lifespan=lifespan)


@app.get("/health")
def health(request: Request):
  return {"status": "ok", "model_id": MODEL_ID, "cuda_graphs": request.app.state.graph_stream is not None}


@app.post("/synthesize")
def synthesize(payload: SpeechRequest, request: Request):
  if not payload.ref_audio and not payload.instruct:
    raise HTTPException(400, "Supply a reference clip or a voice description.")
  sampling = SamplingRequest(
    text=payload.text,
    voice_caption=None if payload.ref_audio else payload.instruct,
    style_caption=payload.instruct if payload.ref_audio else payload.style_caption,
  )
  state = request.app.state
  with TemporaryDirectory(prefix="tomori-irodori5-") as directory:
    path = Path(directory)
    try:
      with state.synthesis_lock:
        if payload.ref_audio:
          try:
            audio = base64.b64decode(payload.ref_audio, validate=True)
          except ValueError as exc:
            raise HTTPException(400, "Invalid base64 reference audio.") from exc
          latent = state.references.resolve(audio, state.runtime, sampling, path / "reference.wav")
          torch.save(latent, path / "reference.pt")
          sampling.ref_latent = str(path / "reference.pt")
        stream = state.graph_stream
        with replay_velocity(state.runtime.model, stream) if stream is not None else nullcontext():
          result = state.runtime.synthesize(sampling)
        if stream is not None:
          # Released capture pools otherwise stay reserved between turns and can push a local LLM out of VRAM.
          torch.cuda.empty_cache()
    except (ValueError, LibsndfileError) as exc:
      raise HTTPException(400, "Invalid synthesis input.") from exc
    wav = save_wav(path / "speech.wav", result.audio, result.sample_rate)
    return Response(wav.read_bytes(), media_type="audio/wav")


if __name__ == "__main__":
  uvicorn.run(app, host=os.getenv("TOMORI_TTS_HOST", "127.0.0.1"), port=int(os.getenv("IRODORI5_PORT", "8019")))
