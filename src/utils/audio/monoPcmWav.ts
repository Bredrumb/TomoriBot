export const MONO_PCM_WAV_HEADER_BYTES = 44;

export function encodeMonoPcm16Wav(audio: readonly Buffer[], sampleRate: number): Buffer {
  const bytes = audio.reduce((total, clip) => total + clip.length, 0);
  const header = Buffer.alloc(MONO_PCM_WAV_HEADER_BYTES);
  header.write("RIFF", 0);
  header.writeUInt32LE(bytes + 36, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(bytes, 40);
  return Buffer.concat([header, ...audio]);
}
