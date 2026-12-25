import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { randomFillSync } from "node:crypto";
import JSZip from "jszip";
import sharp from "sharp";
import { personaSpriteSchema } from "@/types/db/schema";
import { PRESET_EXPORT_VERSION, type PresetExport } from "@/types/preset/presetExport";
import { buildPersonaBundle, readPersonaBundle, optimizeBundleImage } from "@/utils/persona/personaBundleArchive";
import { personaRepository, personaSpriteRepository, serverRepository } from "@/utils/db/repositories";
import { ExpressionWriteError } from "@/utils/db/repositories/ServerRepository";
import * as expressionMedia from "@/utils/storage/expressionMedia";
import {
  exportPersonaBundle,
  restorePersonaBundleAssets,
  restorePersonaBundleExpressions,
} from "@/utils/persona/personaBundleOperations";
import * as speechRepository from "@/utils/db/repositories/SpeechRepository";
import { log } from "@/utils/misc/logger";
import { SPEECH_SAMPLE_MAX_DURATION_SECS } from "@/utils/speech/voiceSampleAddOperation";
import * as avatarStorage from "@/utils/storage/avatarStorage";
import * as charrefStorage from "@/utils/storage/charrefStorage";
import * as voiceStorage from "@/utils/storage/voiceSampleStorage";
import { EmotionKey } from "@/types/misc/emotions";
import { createCustomExpression, createPersona } from "../../helpers/fixtures";

const persona = createPersona({ persona_id: 7, persona_nickname: "Mirri", char_ref_url: null });
const sprite = personaSpriteSchema.parse({
  persona_id: 7,
  sprite_name: "happy",
  sprite_key: "happy",
  avatar_url: "data/avatars/happy.png",
  usage_instructions: "When pleased",
  is_identity: true,
});
const preset: PresetExport = {
  version: PRESET_EXPORT_VERSION,
  type: "preset",
  exported_at: new Date().toISOString(),
  data: {
    tomori_nickname: persona.persona_nickname,
    attribute_list: ["A stargazer"],
    sample_dialogues_in: [],
    sample_dialogues_out: [],
    trigger_words: ["Mirri"],
    char_ref_url: "data/charrefs/source.png",
  },
};
const bundledExpression = {
  name: "Wave custom",
  description: "Use when greeting someone.",
  emotion_key: EmotionKey.JOY,
  link: "https://example.com/wave.gif",
};
const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0).reverse()) restore();
});

async function png(): Promise<Buffer> {
  return await sharp({ create: { width: 8, height: 8, channels: 4, background: "#33669980" } })
    .png()
    .toBuffer();
}

function wav(seconds = 1): Buffer {
  const bytes = Buffer.alloc(44 + 22050 * 2 * seconds);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(22050, 24);
  bytes.writeUInt32LE(44100, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
}

// The metadata parser trusts the `fact` chunk, so this mu-law file claims to last one second whatever its length.
function mislabeledWav(seconds: number): Buffer {
  const bytes = Buffer.alloc(58 + 8000 * seconds, 0xff);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(18, 16);
  bytes.writeUInt16LE(7, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(8000, 28);
  bytes.writeUInt16LE(1, 32);
  bytes.writeUInt16LE(8, 34);
  bytes.writeUInt16LE(0, 36);
  bytes.write("fact", 38);
  bytes.writeUInt32LE(4, 42);
  bytes.writeUInt32LE(8000, 46);
  bytes.write("data", 50);
  bytes.writeUInt32LE(bytes.length - 58, 54);
  return bytes;
}

async function archive(voice = wav()): Promise<Buffer> {
  const image = await png();
  return await buildPersonaBundle({
    preset,
    avatar: image,
    sprites: [{ sprite, pngBuffer: image }],
    characterReference: image,
    voice: { name: "Mirri", ref_text: "星空", buffer: voice, durationMs: 1000 },
    customExpressions: [bundledExpression],
  });
}

describe("persona bundles", () => {
  it("stores simultaneous sprite uploads separately even when their timestamps match", async () => {
    const timestamp = Date.now();
    const frozenTime = spyOn(Date, "now").mockReturnValue(timestamp);
    const references: string[] = [];
    try {
      const buffers = [
        await png(),
        await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } })
          .png()
          .toBuffer(),
      ];
      for (const buffer of buffers) {
        const reference = await avatarStorage.uploadPersonaSpriteToStorage({
          personaId: 7,
          serverDiscId: `bundle-test-${timestamp}`,
          buffer,
        });
        if (!reference) throw new Error("Expected local sprite upload");
        references.push(reference);
      }
      expect(new Set(references).size).toBe(buffers.length);
      for (const [index, reference] of references.entries())
        expect(await avatarStorage.loadStoredPersonaAvatarBuffer(reference)).toEqual(buffers[index]);
    } finally {
      frozenTime.mockRestore();
      await Promise.all(references.map((reference) => avatarStorage.deletePersonaSpriteFromStorage(reference)));
    }
  });

  it("round-trips sprites, reference pixels, voice transcript and voice duration without source storage references", async () => {
    const bundle = await readPersonaBundle(await archive());
    expect(bundle.preset.data.tomori_nickname).toBe(preset.data.tomori_nickname);
    expect(bundle.preset.data.char_ref_url).toBeNull();
    expect(bundle.sprites[0]?.meta).toMatchObject({
      sprite_key: sprite.sprite_key,
      usage_instructions: sprite.usage_instructions,
      is_identity: true,
    });
    expect(await sharp(bundle.avatar).raw().toBuffer()).toEqual(
      await sharp(await png())
        .raw()
        .toBuffer(),
    );
    if (!bundle.characterReference) throw new Error("Expected a bundled character reference");
    expect(await sharp(bundle.characterReference).raw().toBuffer()).toEqual(
      await sharp(await png())
        .raw()
        .toBuffer(),
    );
    expect(bundle.voice).toMatchObject({ name: "Mirri", ref_text: "星空", durationMs: 1000 });
    expect(bundle.voice?.buffer.subarray(0, 4).toString()).toBe("RIFF");
    expect(bundle.customExpressions).toEqual([bundledExpression]);
    expect(preset.data.char_ref_url).not.toBeNull();
  });

  it("reads bundles written before custom expressions were bundled", async () => {
    const zip = await JSZip.loadAsync(await archive());
    const manifest = JSON.parse(await (zip.file("manifest.json")?.async("string") ?? "{}"));
    delete manifest.custom_expressions;
    zip.file("manifest.json", JSON.stringify(manifest));
    const bundle = await readPersonaBundle(await zip.generateAsync({ type: "nodebuffer" }));
    expect(bundle.customExpressions).toEqual([]);
  });

  it("resizes oversized image copies while preserving transparency and the source bytes", async () => {
    const pixels = randomFillSync(Buffer.alloc(1024 * 1024 * 4));
    const original = await sharp(pixels, { raw: { width: 1024, height: 1024, channels: 4 } })
      .png()
      .toBuffer();
    const snapshot = Buffer.from(original);
    const optimized = await optimizeBundleImage(original);
    expect(optimized.length).toBeLessThanOrEqual(1024 * 1024);
    expect((await sharp(optimized).metadata()).width).toBeLessThan(1024);
    expect((await sharp(optimized).metadata()).hasAlpha).toBe(true);
    expect(original).toEqual(snapshot);
  });

  it("rejects missing, undeclared, invalid, and oversized expanded assets before returning import data", async () => {
    const original = await archive();
    for (const mutate of [
      (zip: JSZip) => zip.remove("avatar.png"),
      (zip: JSZip) => zip.file("extra.bin", "unexpected"),
      (zip: JSZip) => zip.file("avatar.png", Buffer.from("invalid image")),
      (zip: JSZip) => zip.file("persona.json", Buffer.alloc(3 * 1024 * 1024)),
      (zip: JSZip) => zip.file("voice.wav", Buffer.from("invalid audio")),
      (zip: JSZip) => zip.file("manifest.json", JSON.stringify({ type: "tomoribot_persona_bundle", version: 2 })),
    ]) {
      const zip = await JSZip.loadAsync(original);
      mutate(zip);
      await expect(
        readPersonaBundle(await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })),
      ).rejects.toThrow();
    }
  });

  it("refuses a directory that repeats a record under one name", async () => {
    const original = await archive();
    const end = original.lastIndexOf("PK\x05\x06");
    const record = original.subarray(original.lastIndexOf("PK\x01\x02"), end);
    const repeated = Buffer.concat(Array.from({ length: 100 }, () => record));
    const tail = Buffer.from(original.subarray(end));
    tail.writeUInt32LE(tail.readUInt32LE(12) + repeated.length, 12);

    await expect(readPersonaBundle(Buffer.concat([original.subarray(0, end), repeated, tail]))).rejects.toThrow();
  });

  it("stops inflating an asset at its declared size", async () => {
    const zip = await JSZip.loadAsync(await archive());
    zip.file("avatar.png", Buffer.alloc(8 * 1024 * 1024));
    const bytes = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    bytes.writeUInt32LE(10, bytes.lastIndexOf("avatar.png") - 46 + 24);

    await expect(readPersonaBundle(bytes)).rejects.toMatchObject({ code: "ERR_BUFFER_TOO_LARGE" });
  });

  it("restores a voice at the duration limit and one stored slightly past it by conversion", async () => {
    for (const seconds of [SPEECH_SAMPLE_MAX_DURATION_SECS, SPEECH_SAMPLE_MAX_DURATION_SECS + 0.5]) {
      const bundle = await readPersonaBundle(await archive(wav(seconds)));
      expect(bundle.voice?.durationMs).toBe(seconds * 1000);
    }
  });

  it("measures the converted voice when its header understates the duration", async () => {
    expect((await readPersonaBundle(await archive(mislabeledWav(20)))).voice?.durationMs).toBe(20_000);
    await expect(
      readPersonaBundle(await archive(mislabeledWav(SPEECH_SAMPLE_MAX_DURATION_SECS + 30))),
    ).rejects.toThrow();
  });

  it("includes the assigned voice audio and refuses unavailable voice or sprite assets", async () => {
    const image = await png();
    const list = spyOn(personaSpriteRepository, "listForPersona").mockResolvedValue([]);
    const sample = spyOn(speechRepository, "loadVoiceSampleById").mockResolvedValue({
      sample_id: 11,
      server_id: persona.server_id,
      name: "Mirri",
      file_path: "voice.wav",
      ref_text: "Hello",
      duration_ms: 1000,
    });
    const audio = spyOn(voiceStorage, "loadStoredVoiceSampleBuffer").mockResolvedValue(wav());
    const loadImage = spyOn(avatarStorage, "loadStoredPersonaAvatarBuffer").mockResolvedValue(null);
    const link = (id: number, overrides: Parameters<typeof createCustomExpression>[0]) =>
      createCustomExpression({
        custom_expression_id: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
        name: `Expression ${id}`,
        original_link: `https://example.com/${id}.gif`,
        ...overrides,
      });
    const customs = spyOn(serverRepository, "loadCustomExpressions").mockResolvedValue([
      link(1, { restricted: true, persona_ids: [persona.persona_id ?? 0, 99] }),
      link(2, { restricted: false }),
      link(3, { restricted: true, persona_ids: [99] }),
      link(4, {
        restricted: true,
        persona_ids: [persona.persona_id ?? 0],
        source_kind: "upload",
        delivery_kind: "stored",
        original_link: null,
        storage_reference: "custom-expressions/1/4/file.png",
        mime_type: "image/png",
        extension: "png",
        byte_size: 100,
      }),
    ]);
    restores.push(
      () => customs.mockRestore(),
      () => list.mockRestore(),
      () => sample.mockRestore(),
      () => audio.mockRestore(),
      () => loadImage.mockRestore(),
    );
    const exported = await readPersonaBundle(await exportPersonaBundle({ persona, preset, avatar: image }));
    expect(exported.voice).toBeNull();
    expect(exported.customExpressions.map((expression) => expression.link)).toEqual(["https://example.com/1.gif"]);
    expect(sample).not.toHaveBeenCalled();
    const input = { persona: { ...persona, speech_voice_sample_id: 11 }, preset, avatar: image };
    expect((await readPersonaBundle(await exportPersonaBundle(input))).voice?.ref_text).toBe("Hello");
    sample.mockResolvedValue({
      sample_id: 11,
      server_id: persona.server_id + 1,
      name: "Juno",
      file_path: "voice.wav",
      duration_ms: 1000,
    });
    await expect(exportPersonaBundle(input)).rejects.toThrow();
    list.mockResolvedValue([sprite]);
    await expect(exportPersonaBundle(input)).rejects.toThrow();
  });

  it("cleans staged assets on a failed transaction and retires previous assets only after success", async () => {
    const bundle = await readPersonaBundle(await archive());
    const events: string[] = [];
    const uploadSprite = spyOn(avatarStorage, "uploadPersonaSpriteToStorage").mockResolvedValue("new-sprite.png");
    const deleteSprite = spyOn(avatarStorage, "deletePersonaSpriteFromStorage").mockImplementation(async (ref) => {
      events.push(`delete:${ref}`);
      return true;
    });
    const uploadRef = spyOn(charrefStorage, "uploadCharRef").mockResolvedValue("new-ref.png");
    const deleteRef = spyOn(charrefStorage, "deleteCharRef").mockResolvedValue(true);
    const insert = spyOn(speechRepository, "insertVoiceSample").mockResolvedValue(22);
    const update = spyOn(speechRepository, "updateVoiceSamplePath").mockResolvedValue(undefined);
    const deleteRow = spyOn(speechRepository, "deleteVoiceSample").mockResolvedValue(true);
    const storeAudio = spyOn(voiceStorage, "storeVoiceSample").mockResolvedValue("new-voice.wav");
    const deleteAudio = spyOn(voiceStorage, "deleteStoredVoiceSample").mockResolvedValue(true);
    const save = spyOn(personaRepository, "replaceBundleAssets").mockImplementation(async () => {
      events.push("write");
      return false;
    });
    restores.push(
      ...[
        uploadSprite,
        deleteSprite,
        uploadRef,
        deleteRef,
        insert,
        update,
        deleteRow,
        storeAudio,
        deleteAudio,
        save,
      ].map((spy) => () => spy.mockRestore()),
    );
    const input = {
      persona,
      serverDiscId: "workspace",
      bundle,
      previousSprites: [sprite],
      previousCharRef: "old-reference.png",
    };
    expect(await restorePersonaBundleAssets(input)).toBe(false);
    expect(events).toEqual(["write", "delete:new-sprite.png"]);
    expect(deleteRef).toHaveBeenCalledWith("new-ref.png", "personas", persona.persona_id);
    expect(deleteRef).not.toHaveBeenCalledWith("old-reference.png", "personas", persona.persona_id);
    expect(deleteAudio).toHaveBeenCalledWith("new-voice.wav", true);
    expect(deleteRow).toHaveBeenCalledWith(22);
    events.length = 0;
    save.mockImplementation(async () => {
      events.push("write");
      return true;
    });
    expect(await restorePersonaBundleAssets(input)).toBe(true);
    expect(deleteRef).toHaveBeenCalledWith("old-reference.png", "personas", persona.persona_id);
    expect(events).toEqual(["write", `delete:${sprite.avatar_url}`]);
    expect(save.mock.calls[1]?.[0]).toMatchObject({
      charRefUrl: "new-ref.png",
      voice: { sampleId: 22, name: "Mirri" },
      sprites: [{ avatar_url: "new-sprite.png", sprite_key: "happy" }],
    });
  });

  it.each(["staged", "published"] as const)("handles rollback of a %s WAV when row deletion fails", async (phase) => {
    const published = phase === "published";
    const bundle = {
      preset,
      avatar: await png(),
      sprites: [],
      characterReference: null,
      voice: { name: "Mirri", ref_text: null, buffer: wav(), durationMs: 1000 },
      customExpressions: [],
    };
    const audioPath = `data/voice-samples/${persona.server_id}/22.wav`;
    const unavailable = new Error("Database unavailable");
    const insert = spyOn(speechRepository, "insertVoiceSample").mockResolvedValue(22);
    const update = spyOn(speechRepository, "updateVoiceSamplePath").mockImplementation(async () => {
      if (!published) throw unavailable;
    });
    const deleteRow = spyOn(speechRepository, "deleteVoiceSample").mockRejectedValue(unavailable);
    const store = spyOn(voiceStorage, "storeVoiceSample").mockResolvedValue(audioPath);
    const deleteAudio = spyOn(voiceStorage, "deleteStoredVoiceSample").mockResolvedValue(true);
    const save = spyOn(personaRepository, "replaceBundleAssets").mockResolvedValue(false);
    const warn = spyOn(log, "warn").mockImplementation(() => {});
    restores.push(...[insert, update, deleteRow, store, deleteAudio, save, warn].map((spy) => () => spy.mockRestore()));

    expect(await restorePersonaBundleAssets({ persona, serverDiscId: "workspace", bundle, previousSprites: [] })).toBe(
      false,
    );
    if (published) expect(deleteAudio).not.toHaveBeenCalled();
    else expect(deleteAudio).toHaveBeenCalledWith(audioPath);
    expect(warn.mock.calls.some(([, error]) => error === unavailable)).toBe(true);
  });

  it("restores bundled links limited to the persona, renaming clashes, reusing matches, and skipping the rest", async () => {
    const personaId = persona.persona_id ?? 0;
    const existing = [
      createCustomExpression({ name: "Wave custom", original_link: "https://example.com/other.gif" }),
      createCustomExpression({
        custom_expression_id: "00000000-0000-4000-8000-000000000002",
        name: "Shared",
        name_key: "shared",
        original_link: "https://example.com/shared.gif",
        restricted: true,
        persona_ids: [99],
        revision: 3,
      }),
    ];
    const load = spyOn(serverRepository, "loadCustomExpressions").mockResolvedValue(existing);
    const prepare = spyOn(expressionMedia, "prepareLinkExpressionMedia").mockImplementation(async (link) => {
      if (link.includes("blocked")) throw new expressionMedia.ExpressionMediaError("url");
      return {
        source_kind: "link",
        delivery_kind: "link",
        original_link: link,
        storage_reference: null,
        mime_type: null,
        extension: null,
        byte_size: null,
      };
    });
    const saved: Array<{ name: string; allowedPersonaId?: number }> = [];
    const save = spyOn(serverRepository, "saveCustomExpression").mockImplementation(
      async (_server, _id, _rev, input) => {
        if (saved.length === 2) throw new ExpressionWriteError("link_limit");
        saved.push({ name: input.name, allowedPersonaId: input.allowedPersonaId });
      },
    );
    const allow = spyOn(serverRepository, "setCustomExpressionPersona").mockResolvedValue(undefined);
    restores.push(...[load, prepare, save, allow].map((spy) => () => spy.mockRestore()));
    const entry = (name: string, link: string) => ({ ...bundledExpression, name, link });

    const result = await restorePersonaBundleExpressions({
      persona,
      nativeStickerNames: ["Native"],
      expressions: [
        entry("Wave custom", "https://example.com/wave.gif"),
        entry("native", "https://example.com/native.gif"),
        entry("Anything", "https://example.com/shared.gif"),
        entry("Blocked", "https://blocked.example/x.gif"),
        entry("Over limit", "https://example.com/over.gif"),
        entry("Shared again", "https://example.com/shared.gif"),
      ],
    });

    expect(saved).toEqual([
      { name: "Wave custom 2", allowedPersonaId: personaId },
      { name: "native 2", allowedPersonaId: personaId },
    ]);
    expect(allow).toHaveBeenCalledTimes(1);
    expect(allow.mock.calls[0]).toEqual([persona.server_id, existing[1].custom_expression_id, 3, personaId, true]);
    expect(result).toEqual({ restored: 4, skipped: 2 });
  });
});
