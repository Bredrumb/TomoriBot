import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, spyOn } from "bun:test";
import { convertAudioToTranscriptionMp3, convertAudioWithFfmpeg } from "@/utils/audio/ffmpegConvert";
import { createSpeechMp3, createSpeechWav } from "../../helpers/speechAudio";

function streamingManifest(mediaUrl: string): Buffer {
  return Buffer.from(
    `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT1S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
  <Period><AdaptationSet mimeType="audio/mp4"><Representation id="0" bandwidth="64000"><BaseURL>${mediaUrl}</BaseURL></Representation></AdaptationSet></Period>
</MPD>`,
  );
}

describe("audio conversion", () => {
  it("refuses an upload that names another URL or local file as its audio", async () => {
    const audio = await createSpeechMp3();
    const directory = await mkdtemp(join(tmpdir(), "tomori-manifest-"));
    const localFile = join(directory, "private.mp4");
    await writeFile(localFile, audio);
    const requests: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        requests.push(request.url);
        return new Response(new Uint8Array(audio));
      },
    });
    try {
      const opened: string[] = [];
      for (const target of [`http://127.0.0.1:${server.port}/private.mp4`, localFile]) {
        await convertAudioToTranscriptionMp3(streamingManifest(target)).then(
          () => opened.push(target),
          () => undefined,
        );
      }
      expect(opened).toEqual([]);
      expect(requests).toEqual([]);
    } finally {
      server.stop(true);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("still converts each audio type that uploads commonly use", async () => {
    const speech = createSpeechWav();
    const refused: string[] = [];
    for (const extension of ["aac", "flac", "m4a", "mp3", "ogg", "opus", "wav", "webm"]) {
      const upload = await convertAudioWithFfmpeg(speech, { args: [], extension });
      await convertAudioToTranscriptionMp3(upload).catch(() => refused.push(extension));
    }
    expect(refused).toEqual([]);
  });

  it("stops at its own deadline when the caller sets none", async () => {
    const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeout = spyOn(AbortSignal, "timeout").mockImplementation(() => nativeTimeout(5));
    try {
      await expect(convertAudioToTranscriptionMp3(createSpeechWav(60))).rejects.toThrow();
    } finally {
      timeout.mockRestore();
    }
  });
});
