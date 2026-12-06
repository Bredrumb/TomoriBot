const VOICE_TRANSCRIPT_CACHE_TTL_MS = 120 * 60 * 1_000;

export interface VoiceTranscriptEntry {
  transcript: string;
  source: "user_stt" | "tts";
}

interface StoredEntry {
  transcript: string | null;
  source: VoiceTranscriptEntry["source"];
  cachedAt: number;
}

const cache = new Map<string, StoredEntry>();

function readFreshEntry(messageId: string): StoredEntry | null {
  const entry = cache.get(messageId);
  if (!entry) return null;

  if (Date.now() - entry.cachedAt > VOICE_TRANSCRIPT_CACHE_TTL_MS) {
    cache.delete(messageId);
    return null;
  }

  return entry;
}

export function getCachedVoiceTranscript(messageId: string): VoiceTranscriptEntry | null {
  const entry = readFreshEntry(messageId);
  return entry?.transcript ? { transcript: entry.transcript, source: entry.source } : null;
}

export function hasCachedVoiceTranscriptOutcome(messageId: string): boolean {
  return readFreshEntry(messageId) !== null;
}

export function setCachedVoiceTranscript(messageId: string, transcript: string, source: "user_stt" | "tts"): void {
  cache.set(messageId, { transcript, source, cachedAt: Date.now() });
}

export function setVoiceTranscriptUnavailable(messageId: string): void {
  cache.set(messageId, { transcript: null, source: "user_stt", cachedAt: Date.now() });
}

export function clearVoiceTranscriptCache(): void {
  cache.clear();
}

export function getVoiceTranscriptCacheSize(): number {
  return cache.size;
}
