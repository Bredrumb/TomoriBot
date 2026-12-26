import { beforeEach, describe, expect, it } from "bun:test";
import { isPersonaImageOwnedByServer } from "@/utils/storage/avatarStorage";
import { isVoiceSampleOwnedBy } from "@/utils/storage/voiceSampleStorage";
import { useEnvSandbox } from "../../helpers/env";

const HOST = "https://files.example.test";

describe("isPersonaImageOwnedByServer", () => {
  const CONFIGS = [
    { backend: "s3", bucket: "fixture", prefix: "avatars", publicBaseUrl: HOST, region: "us-east-1" },
    { backend: "gcs", bucket: "fixture", prefix: "avatars", publicBaseUrl: HOST },
  ] as const;

  it.each([
    [`${HOST}/avatars/servers/1234/personas/5/1.png`, true],
    [`${HOST}/avatars/servers/1234/personas/5/sprites/a.png`, true],
    [`${HOST}/avatars/servers/12345/personas/5/1.png`, false],
    [`${HOST}/avatars/servers/unknown/personas/5/1.png`, false],
    [`${HOST}/avatars/presets/4/avatar-a.png`, false],
    ["https://cdn.discordapp.com/avatars/servers/1234/personas/5/1.png", false],
    ["data/avatars/servers/1234/personas/5/1.png", true],
    ["data/avatars/servers/1234/personas/../../9/personas/5/1.png", false],
    ["data/avatars/presets/4/avatar-a.png", false],
  ])("%s belongs to server 1234: %p", (reference, owned) => {
    for (const config of CONFIGS) expect(isPersonaImageOwnedByServer(reference, "1234", config)).toBe(owned);
  });

  it("judges an S3 URL by the key that a delete would use", () => {
    const reference = `${HOST}/avatars/servers/1234/personas/%2e%2e/../9/personas/5/1.png`;
    expect(isPersonaImageOwnedByServer(reference, "1234", CONFIGS[0])).toBe(false);
  });

  it("cannot prove a remote owner without configured storage", () => {
    expect(isPersonaImageOwnedByServer(`${HOST}/avatars/servers/1234/personas/5/1.png`, "1234", null)).toBe(false);
  });
});

describe("isVoiceSampleOwnedBy", () => {
  useEnvSandbox([
    "RUN_ENV",
    "VOICE_SAMPLE_GCS_BUCKET",
    "VOICE_SAMPLE_GCS_PREFIX",
    "VOICE_SAMPLE_S3_BUCKET",
    "VOICE_SAMPLE_PUBLIC_BASE_URL",
  ]);

  beforeEach(() => {
    process.env.RUN_ENV = "production";
    process.env.VOICE_SAMPLE_GCS_BUCKET = "fixture";
    process.env.VOICE_SAMPLE_GCS_PREFIX = "voice-samples";
    process.env.VOICE_SAMPLE_S3_BUCKET = "";
    process.env.VOICE_SAMPLE_PUBLIC_BASE_URL = HOST;
  });

  it.each([
    [`${HOST}/voice-samples/servers/7/samples/3.wav`, true],
    [`${HOST}/voice-samples/servers/7/samples/4.wav`, false],
    [`${HOST}/voice-samples/servers/8/samples/3.wav`, false],
    ["https://elsewhere.example.test/voice-samples/servers/7/samples/3.wav", false],
    ["data/voice-samples/7/3.wav", true],
    ["7/3.wav", true],
    ["data/voice-samples/8/3.wav", false],
    ["data/voice-samples/7", false],
  ])("%s is sample 3 of server 7: %p", (reference, owned) => {
    expect(isVoiceSampleOwnedBy(reference, { serverId: 7, sampleId: 3 })).toBe(owned);
  });
});
