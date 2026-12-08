export class ResponseSizeError extends Error {}

export async function readBoundedResponse(response: Response, maxBytes: number, signal?: AbortSignal): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of streamBoundedResponse(response, maxBytes, signal)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export async function* streamBoundedResponse(response: Response, maxBytes: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!response.body) return;
  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  let totalBytes = 0;
  let completed = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) {
        completed = true;
        break;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) throw new ResponseSizeError(`Response exceeds ${maxBytes} bytes`);
      yield value;
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    // Detaching the reader would leave an oversized response downloading in the background.
    if (!completed) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
