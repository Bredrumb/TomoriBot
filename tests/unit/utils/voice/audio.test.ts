import { describe, expect, it, mock, spyOn } from "bun:test";
import * as childProcess from "node:child_process";
import * as opus from "libopus-wasm";
import {
  createVoiceAudioConsumer,
  createVoiceOpusDecoder,
  decodeOpusFramesToMonoPcm,
  downsample48To16,
  encodeVoicePcmToOpusFrames,
  encodeWavMono,
  opusFramesToSttWav,
} from "@/utils/voice/audio";
import { createClauseSynthesizer, createSpokenReplyPlayback } from "@/utils/voice/spokenReplyPlayback";
import { createSpeechWav } from "../../../helpers/speechAudio";

function sineStereoPcm(sampleCount: number, frequency = 440): Int16Array {
  const pcm = new Int16Array(sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = Math.round(10000 * Math.sin((2 * Math.PI * frequency * i) / 48000));
    pcm[i * 2] = sample;
    pcm[i * 2 + 1] = sample;
  }
  return pcm;
}

describe("voice audio helpers", () => {
  it("keeps concurrent microphone streams independent while encoding a reply", async () => {
    const pcm = sineStereoPcm(960 * 4);
    const frames = await encodeVoicePcmToOpusFrames(pcm);
    const expected = await decodeOpusFramesToMonoPcm(frames);
    using codecs = new DisposableStack();
    const receivers = [];
    for (let i = 0; i < 4; i++) receivers.push(codecs.use(await createVoiceOpusDecoder()));
    for (const receiver of receivers) {
      expect(receiver.decode(frames.slice(0, 2))).toEqual(expected.subarray(0, 1920));
    }
    expect(await encodeVoicePcmToOpusFrames(pcm)).toEqual(frames);
    for (const receiver of receivers) {
      expect(receiver.decode(frames.slice(2))).toEqual(expected.subarray(1920));
    }
  });

  it("cancels the provider stream without starting FFmpeg if the Opus encoder cannot open", async () => {
    using spawn = spyOn(childProcess, "spawn");
    const failure = new Error("Encoder unavailable");
    using _encoder = spyOn(opus, "createEncoder").mockRejectedValueOnce(failure);
    const cancel = mock(() => {});
    const response = new Response(new ReadableStream({ cancel }));
    const consume = createVoiceAudioConsumer(async () => {});
    await expect(consume(response, { codec: "mp3" }, 4096, AbortSignal.timeout(4000))).rejects.toBe(failure);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("stops FFmpeg and cancels the open provider stream when playback fails", async () => {
    using spawn = spyOn(childProcess, "spawn");
    const cancel = mock(() => {});
    const audio = createSpeechWav(0.4).subarray(44);
    const response = new Response(
      new ReadableStream({
        start(stream) {
          stream.enqueue(audio);
        },
        cancel,
      }),
    );
    const failure = new Error("Playback stopped");
    const consume = createVoiceAudioConsumer(async () => {
      throw failure;
    });
    await expect(
      consume(response, { codec: "pcm16", sampleRate: 24_000 }, audio.length, AbortSignal.timeout(4000)),
    ).rejects.toBe(failure);
    expect(cancel).toHaveBeenCalledTimes(1);
    const child = spawn.mock.results.at(-1)?.value;
    if (!(child instanceof childProcess.ChildProcess)) throw new Error("Missing FFmpeg process");
    expect(child.signalCode ?? child.exitCode).not.toBeNull();
  });

  it("converts a five-second synthesized WAV to Opus with audio in the partial final frame", async () => {
    const durationSeconds = 5.01;
    const synthesizeClause = createClauseSynthesizer(async () => createSpeechWav(durationSeconds));
    const frames = (await synthesizeClause("Bring the map."))?.frames ?? [];
    expect(frames.length).toBe(Math.ceil(durationSeconds * 50));
    const decoded = await decodeOpusFramesToMonoPcm(frames);
    expect(decoded.length).toBe(frames.length * 960);
    expect(Math.max(...decoded.subarray(-960).map(Math.abs))).toBeGreaterThan(1_000);
  });

  it("skips invalid synthesized audio and plays the next clause", async () => {
    const durationSeconds = 0.2;
    const synthesizeClause = createClauseSynthesizer(async (clause) =>
      clause.startsWith("Skip") ? Buffer.from("RIFF") : createSpeechWav(durationSeconds),
    );
    const playback = createSpokenReplyPlayback((clause, _emit, signal) => synthesizeClause(clause, signal), 2000);
    playback.push("Skip this. Then bring the map.");
    playback.end();

    const frames: Buffer[] = [];
    for await (const frame of playback) frames.push(frame);
    expect(playback.clauses).toBe(1);
    expect(frames.length).toBe(durationSeconds * 50);
  });

  it.each([
    "buffered",
    "streamed",
  ])("keeps the final word when %s speech is cut off during trailing silence", async (route) => {
    const sampleRate = 24_000;
    const pcm = new Int16Array(sampleRate * 0.6);
    const voice = createSpeechWav(0.16).subarray(44);
    pcm.set(new Int16Array(voice.buffer, voice.byteOffset, voice.length / 2), sampleRate * 0.1);
    const synthesize = createClauseSynthesizer(async () => encodeWavMono(pcm, sampleRate));
    const playback = createSpokenReplyPlayback(async (clause, emit, signal) => {
      if (route === "buffered") return synthesize(clause, signal);
      const bytes = new Uint8Array(pcm.buffer);
      await createVoiceAudioConsumer(emit)(new Response(bytes), { codec: "pcm16", sampleRate }, bytes.length, signal);
    }, 2000);
    const reply = "Most people find the attic eerie.";
    playback.push(reply, true);
    playback.end();

    const queued: Buffer[] = [];
    for await (const packet of playback) queued.push(packet);
    const read = () => queued.shift() ?? null;
    for (let frame = 0; frame < 4; frame++) {
      playback.readPacket(read);
      playback.packetDispatched(true);
    }
    expect(playback.heardText).toBe("");
    for (let frame = 4; frame < 17; frame++) {
      playback.readPacket(read);
      playback.packetDispatched(true);
    }
    expect(queued.length).toBeGreaterThan(0);
    expect(playback.heardText).toBe(reply);
  });

  it("decodes split PCM samples while the stream is open and preserves the last partial Opus frame", async () => {
    const audio = createSpeechWav(0.31).subarray(44);
    const remainder = Promise.withResolvers<void>();
    const firstPacket = Promise.withResolvers<void>();
    const frames: Buffer[] = [];
    const consume = createVoiceAudioConsumer(async (packet) => {
      frames.push(packet);
      firstPacket.resolve();
    });
    const response = new Response(
      new ReadableStream({
        async start(stream) {
          stream.enqueue(audio.subarray(0, 3));
          stream.enqueue(audio.subarray(3, 8193));
          await remainder.promise;
          stream.enqueue(audio.subarray(8193));
          stream.close();
        },
      }),
    );
    const decoding = consume(response, { codec: "pcm16", sampleRate: 24000 }, audio.length, AbortSignal.timeout(4000));
    try {
      const started = await Promise.race([firstPacket.promise.then(() => true), Bun.sleep(2000).then(() => false)]);
      expect(started).toBe(true);
      expect(frames.length).toBeLessThan(16);
    } finally {
      remainder.resolve();
      await decoding;
    }
    expect(frames).toHaveLength(16);
    const decoded = await decodeOpusFramesToMonoPcm(frames);
    expect(Math.max(...decoded.subarray(-960).map(Math.abs))).toBeGreaterThan(1_000);
  });

  it("writes a WAV header matching the payload and sample rate", () => {
    const pcm = new Int16Array([100, -100, 200, -200]);
    const wav = encodeWavMono(pcm, 16000);

    expect(wav.subarray(0, 4).toString()).toBe("RIFF");
    expect(wav.subarray(8, 12).toString()).toBe("WAVE");
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.subarray(36, 40).toString()).toBe("data");
    expect(wav.readUInt32LE(40)).toBe(pcm.byteLength);
    expect(wav.length).toBe(44 + pcm.byteLength);
  });

  it("downsamples 48 kHz to 16 kHz by taking every third sample", () => {
    const pcm48 = Int16Array.from({ length: 96 }, (_, i) => i);
    const pcm16 = downsample48To16(pcm48);

    expect(pcm16.length).toBe(32);
    expect(pcm16[0]).toBe(0);
    expect(pcm16[1]).toBe(3);
    expect(pcm16[31]).toBe(93);
  });

  it("encodes a tone that decodes back as that tone rather than as static", async () => {
    const frames = await encodeVoicePcmToOpusFrames(sineStereoPcm(960 * 25));
    const decoded = await decodeOpusFramesToMonoPcm(frames);

    let best = 0;
    for (let lag = 0; lag <= 960 * 6; lag += 1) {
      let sxx = 0;
      let sxy = 0;
      let syy = 0;
      for (let i = 4800; i < 9600; i += 1) {
        const x = Math.sin((2 * Math.PI * 440 * i) / 48000);
        const y = (decoded[i + lag] ?? 0) / 10000;
        sxx += x * x;
        sxy += x * y;
        syy += y * y;
      }
      const r = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
      if (Math.abs(r) > best) best = Math.abs(r);
    }
    expect(best).toBeGreaterThan(0.9);
  });

  it("round-trips PCM through Opus encode and decode with matching length and signal", async () => {
    const pcm = sineStereoPcm(960 * 5);
    const frames = await encodeVoicePcmToOpusFrames(pcm);
    expect(frames.length).toBe(5);

    const decoded = await decodeOpusFramesToMonoPcm(frames);
    expect(decoded.length).toBe(960 * 5);

    let energy = 0;
    for (const sample of decoded) energy += sample * sample;
    expect(energy / decoded.length).toBeGreaterThan(1_000_000);
  });

  it("keeps every frame's audio in order instead of letting later frames overwrite earlier ones", async () => {
    const loud = sineStereoPcm(960 * 3);
    const quiet = new Int16Array(960 * 2 * 2);
    const frames = await encodeVoicePcmToOpusFrames(Int16Array.from([...loud, ...quiet]));
    expect(frames.length).toBe(5);

    const decoded = await decodeOpusFramesToMonoPcm(frames);
    expect(decoded.length).toBe(960 * 5);

    let peakFirst = 0;
    for (let i = 0; i < 960 * 3; i += 1) peakFirst = Math.max(peakFirst, Math.abs(decoded[i] ?? 0));
    let peakLast = 0;
    for (let i = 960 * 4; i < 960 * 5; i += 1) peakLast = Math.max(peakLast, Math.abs(decoded[i] ?? 0));

    expect(peakFirst).toBeGreaterThan(1_000);
    expect(peakLast).toBeLessThan(peakFirst / 10);
  });

  it("decodes mono packets from Discord mobile", async () => {
    using encoder = await opus.createEncoder({ sampleRate: 48_000, channels: 1, application: opus.Application.Voip });
    const frames: Buffer[] = [];
    for (let n = 0; n < 4; n += 1) {
      const mono = new Int16Array(960);
      for (let i = 0; i < 960; i += 1) {
        mono[i] = Math.round(10000 * Math.sin((2 * Math.PI * 440 * (n * 960 + i)) / 48000));
      }
      frames.push(Buffer.from(encoder.encode(mono)));
    }
    const decoded = await decodeOpusFramesToMonoPcm(frames);
    expect(decoded.length).toBe(960 * 4);
    let energy = 0;
    for (const sample of decoded) energy += sample * sample;
    expect(energy / decoded.length).toBeGreaterThan(1_000_000);
  });

  it("keeps the rest of a microphone turn after a damaged packet", async () => {
    const frames = await encodeVoicePcmToOpusFrames(sineStereoPcm(960 * 3));
    const decoded = await decodeOpusFramesToMonoPcm([frames[0], Buffer.from([0xff]), frames[1], frames[2]]);
    expect(decoded).toEqual(await decodeOpusFramesToMonoPcm(frames));
  });

  it("turns Opus frames into a 16 kHz WAV one third the decoded sample count", async () => {
    const frames = await encodeVoicePcmToOpusFrames(sineStereoPcm(960 * 10));
    const wav = await opusFramesToSttWav(frames);

    expect(wav.subarray(0, 4).toString()).toBe("RIFF");
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt32LE(40)).toBe(((960 * 10) / 3) * 2);
  });

  it("decodes an empty frame list to empty PCM", async () => {
    expect(await decodeOpusFramesToMonoPcm([])).toHaveLength(0);
    expect(await encodeVoicePcmToOpusFrames(new Int16Array(0))).toEqual([]);
  });
});
