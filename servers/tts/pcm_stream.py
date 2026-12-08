import io
from collections.abc import Generator

import soundfile as sf
from anyio import CancelScope, CapacityLimiter, Lock, to_thread
from fastapi.responses import StreamingResponse


PCM_STREAM_MIME = "application/octet-stream"


def encode_pcm16(samples, sample_rate: int) -> bytes:
    buffer = io.BytesIO()
    sf.write(buffer, samples, sample_rate, format="RAW", subtype="PCM_16", endian="LITTLE")
    return buffer.getvalue()


class PcmStreamResponse(StreamingResponse):
    _stream_lock = Lock()

    def __init__(self, chunks: Generator[bytes, None, None], sample_rate: int):
        self.chunks = chunks
        super().__init__(
            self._iterate(),
            media_type=PCM_STREAM_MIME,
            headers={"X-Audio-Sample-Rate": str(sample_rate), "Vary": "Accept"},
        )

    async def _iterate(self):
        while True:
            chunk = await to_thread.run_sync(next, self.chunks, None, limiter=self._worker)
            if chunk is None:
                return
            yield chunk

    async def stream_response(self, send):
        async with self._stream_lock:
            # Regular synthesis can occupy the default worker pool while waiting for the model lock.
            self._worker = CapacityLimiter(1)
            try:
                await super().stream_response(send)
            finally:
                with CancelScope(shield=True):
                    await to_thread.run_sync(self.chunks.close, limiter=self._worker)
