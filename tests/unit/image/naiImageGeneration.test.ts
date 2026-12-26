import { expect, spyOn, test } from "bun:test";
import JSZip from "jszip";
import sharp from "sharp";
import {
  extractPngFromZipResponse,
  generateNovelAiImage,
  naiImageRequestSignal,
  supportsNaiPreciseReference,
  usesNaiStructuredPromptFormat,
} from "@/utils/image/naiImageGeneration";
import { segmentImage } from "@/utils/image/segmentationService";
import { resolveNaiImageParams } from "@/utils/image/naiImageParams";
import { createPersona } from "../../helpers/fixtures";

test("uses the structured prompt schema for NovelAI Diffusion V4 and V5", () => {
  expect(usesNaiStructuredPromptFormat("nai-diffusion-4-5-full")).toBe(true);
  expect(usesNaiStructuredPromptFormat("nai-diffusion-5-curated")).toBe(true);
  expect(usesNaiStructuredPromptFormat("nai-diffusion-3-furry")).toBe(false);
});

const imageOptions = {
  apiKey: "synthetic-key",
  prompt: "portrait",
  negativePrompt: "grain",
  orientation: "portrait",
  imageParams: resolveNaiImageParams(createPersona().config),
};

test.each([
  ["nai-diffusion-5-full", "landscape", 768, 512, true],
  ["nai-diffusion-4-5-curated", "square", 640, 640, true],
  ["nai-diffusion-5-full", "landscape", 1216, 832, false],
  ["nai-diffusion-4-5-curated", "square", 1024, 1024, false],
  ["nai-diffusion-3-furry", "landscape", 1216, 832, true],
] as const)("requests %s %s at %d x %d", async (model, orientation, width, height, playfulInteraction) => {
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } })
    .png()
    .toBuffer();
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(await zipResponse({ "image.png": png }));
  try {
    await generateNovelAiImage({ ...imageOptions, model, orientation, playfulInteraction });
    const { parameters } = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(parameters).toMatchObject({ width, height });
  } finally {
    fetchSpy.mockRestore();
  }
});

test("encodes each V5 reference role alongside the corresponding image and keeps character layout separate", async () => {
  const roles = ["character", "outfit", "style", "character_style"] as const;
  const references = await Promise.all(
    roles.map(async (role, i) => ({
      role,
      data: (
        await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: i * 50, g: 10, b: 150 } } })
          .png()
          .toBuffer()
      ).toString("base64"),
    })),
  );
  const fetchSpy = spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  try {
    for (const model of ["nai-diffusion-5-full", "nai-diffusion-5-curated"]) {
      fetchSpy.mockResolvedValueOnce(await zipResponse({ "image.png": Buffer.from(references[0].data, "base64") }));
      const center = { x: 0.3, y: 0.5 };
      await generateNovelAiImage({ ...imageOptions, model, references, characters: [{ prompt: "red hair", center }] });
      const { parameters } = JSON.parse(String(fetchSpy.mock.calls.at(-1)?.[1]?.body));
      expect(parameters.director_reference_images).toEqual(references.map((reference) => reference.data));
      expect(
        parameters.director_reference_descriptions.map(
          ({ caption }: { caption: { base_caption: string } }) => caption.base_caption,
        ),
      ).toEqual(["character", "costume", "style", "character&style"]);
      expect(parameters.director_reference_information_extracted).toEqual(roles.map(() => 1));
      expect(parameters.director_reference_strength_values).toEqual(roles.map(() => 1));
      expect(parameters.director_reference_secondary_strength_values).toEqual(roles.map(() => 0));
      expect(parameters.v4_prompt.use_coords).toBe(true);
      expect(parameters.v4_prompt.caption.char_captions).toEqual([{ char_caption: "red hair", centers: [center] }]);
      expect(parameters.v4_negative_prompt.caption.base_caption).toBe("grain");
    }
  } finally {
    fetchSpy.mockRestore();
  }
});

test("aligns the selected source and mask and submits an infill request with matching dimensions", async () => {
  const source = await sharp({ create: { width: 259, height: 195, channels: 3, background: "blue" } })
    .png()
    .toBuffer();
  const boxes = [{ label: "hat", box_2d: [250, 250, 750, 750] }];
  const fetchSpy = spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Unexpected request"))
    .mockResolvedValueOnce(
      Response.json({ candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(boxes) }] } }] }),
    )
    .mockResolvedValueOnce(await zipResponse({ "image.png": source }));
  try {
    const {
      sourceBase64: image,
      maskBase64: mask,
      imageWidth: width,
      imageHeight: height,
    } = await segmentImage(source.toString("base64"), "hat", "synthetic-google");
    for (const data of [image, mask]) {
      expect(await sharp(Buffer.from(data, "base64")).metadata()).toMatchObject({ width, height });
    }
    expect(width % 64).toBe(0);
    expect(height % 64).toBe(0);
    const pixels = await sharp(Buffer.from(mask, "base64")).raw().toBuffer();
    expect(pixels[3]).toBe(0);
    expect(pixels[(width * (height / 2) + width / 2) * 4 + 3]).toBe(255);
    await generateNovelAiImage({
      ...imageOptions,
      model: "nai-diffusion-4-5-full",
      inpaint: { image, mask, width, height },
    });
    const payload = JSON.parse(String(fetchSpy.mock.calls.at(-1)?.[1]?.body));
    expect(payload).toMatchObject({
      action: "infill",
      model: "nai-diffusion-4-5-full-inpainting",
      parameters: { width, height, image, mask, add_original_image: true },
    });
  } finally {
    fetchSpy.mockRestore();
  }
});

test("rejects unsupported references and edit combinations before calling the provider", async () => {
  const image = (
    await sharp({ create: { width: 64, height: 64, channels: 3, background: "white" } })
      .png()
      .toBuffer()
  ).toString("base64");
  const inpaint = { image, mask: image, width: 64, height: 64 };
  const fetchSpy = spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  try {
    for (const model of ["nai-diffusion-4-5-full", "nai-diffusion-4-5-curated"]) {
      expect(supportsNaiPreciseReference(model, "style")).toBe(true);
      await expect(
        generateNovelAiImage({ ...imageOptions, model, references: [{ role: "outfit", data: image }] }),
      ).rejects.toThrow();
      await expect(
        generateNovelAiImage({ ...imageOptions, model, inpaint, references: [{ role: "character", data: image }] }),
      ).rejects.toThrow();
    }
    await expect(generateNovelAiImage({ ...imageOptions, model: "nai-diffusion-5-full", inpaint })).rejects.toThrow();
    await expect(
      generateNovelAiImage({
        ...imageOptions,
        model: "nai-diffusion-3",
        references: [{ role: "character", data: image }],
      }),
    ).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
});

test("keeps a failed V4.5 reference request visible instead of retrying without it", async () => {
  const reference = (
    await sharp({ create: { width: 1, height: 1, channels: 3, background: "white" } })
      .png()
      .toBuffer()
  ).toString("base64");
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response("Invalid reference test-key", { status: 400, statusText: "Bad Request" }),
  );
  try {
    await expect(
      generateNovelAiImage({
        apiKey: "test-key",
        model: "nai-diffusion-4-5-full",
        prompt: "portrait",
        negativePrompt: "",
        orientation: "portrait",
        imageParams: resolveNaiImageParams(createPersona().config),
        references: [{ data: reference, role: "character_style" }],
      }),
    ).rejects.toMatchObject({ status: 400, message: expect.not.stringContaining("test-key") });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const request = fetchSpy.mock.calls[0]?.[1];
    const payload = JSON.parse(String(request?.body));
    expect(payload.parameters.director_reference_images).toEqual([reference]);
    expect(payload.parameters.director_reference_descriptions[0].caption.base_caption).toBe("character&style");
    expect(payload.parameters.director_reference_strength_values).toEqual([0.6]);
  } finally {
    fetchSpy.mockRestore();
  }
});

async function zipResponse(files: Record<string, Buffer>): Promise<Response> {
  const zip = new JSZip();
  for (const [name, data] of Object.entries(files)) zip.file(name, data);
  return new Response(await zip.generateAsync({ type: "blob", compression: "DEFLATE" }));
}

test("extracts the generated PNG from a NovelAI ZIP", async () => {
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } })
    .png()
    .toBuffer();
  expect(await extractPngFromZipResponse(await zipResponse({ "image_0.png": png }))).toEqual(png);
});

test("refuses an entry that would inflate past the limit before inflating it", async () => {
  // 40 MiB of zeros deflates to a few dozen kilobytes, so only the declared size reveals it.
  const bomb = await zipResponse({ "image_0.png": Buffer.alloc(40 * 1024 * 1024) });
  await expect(extractPngFromZipResponse(bomb)).rejects.toThrow("declares no size or more");
});

test("refuses archives with too many entries and stops reading an oversized archive", async () => {
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`part_${index}.png`, Buffer.from("x")]));
  await expect(extractPngFromZipResponse(await zipResponse(many))).rejects.toThrow("entries");

  let produced = 0;
  const chunk = new Uint8Array(1024 * 1024);
  const endless = new Response(
    new ReadableStream({
      pull(controller) {
        produced += chunk.byteLength;
        controller.enqueue(chunk);
      },
    }),
  );
  await expect(extractPngFromZipResponse(endless)).rejects.toThrow("exceeds");
  expect(produced).toBeLessThanOrEqual(34 * 1024 * 1024);
});

test("bounds a NovelAI error body and joins cancellation with the request deadline", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response("E".repeat(2 * 1024 * 1024), { status: 500, statusText: "Server Error" }),
  );
  try {
    const failure = await generateNovelAiImage({
      apiKey: "test-key",
      model: "nai-diffusion-3",
      prompt: "portrait",
      negativePrompt: "",
      orientation: "portrait",
      imageParams: resolveNaiImageParams(createPersona().config),
    }).catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message.length).toBeLessThan(1000);
    expect((fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined)?.signal).toBeInstanceOf(AbortSignal);
  } finally {
    fetchSpy.mockRestore();
  }

  const controller = new AbortController();
  const signal = naiImageRequestSignal(controller.signal);
  expect(signal.aborted).toBe(false);
  controller.abort();
  expect(signal.aborted).toBe(true);
});
