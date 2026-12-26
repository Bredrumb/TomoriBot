import { afterEach, beforeAll, expect, it, mock, spyOn } from "bun:test";
import { AttachmentBuilder, type Client, type Message } from "discord.js";
import sharp from "sharp";
import { GenerateImageTool } from "@/tools/functionCalls/generateImageTool";
import * as imageCapabilities from "@/tools/functionCalls/generateImageToolCapabilities";
import { GenerateVideoTool } from "@/tools/functionCalls/generateVideoTool";
import {
  PrivacyLevel,
  customEndpointSchema,
  savedProviderConfigSchema,
  userSavedProviderConfigSchema,
  videoGenerationModelSchema,
} from "@/types/db/schema";
import type { ToolContext } from "@/types/tool/interfaces";
import * as comfyUi from "@/providers/custom/customComfyUiEndpoint";
import * as dispatcher from "@/providers/custom/customEndpointDispatcher";
import { configRepository, llmModelRepo } from "@/utils/db/repositories";
import * as delivery from "@/utils/discord/webhook/toolMediaDelivery";
import * as minimalNoticeBodies from "@/utils/discord/minimalNoticeBodies";
import * as naiModels from "@/utils/image/naiDiffusionModels";
import * as naiGeneration from "@/utils/image/naiImageGeneration";
import * as imageQuota from "@/utils/quota/imageQuotaManager";
import * as credentials from "@/utils/provider/credentialResolver";
import * as providerMetrics from "@/utils/provider/providerErrorMetrics";
import * as extractor from "@/utils/image/imageExtractor";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { initializeLocalizer } from "@/utils/text/localizer";
import * as avatarResolver from "@/utils/discord/avatarResolver";
import * as roster from "@/utils/cache/tomoriStateCache";
import * as userCache from "@/utils/cache/userCache";
import * as downloads from "@/utils/security/safeDownload";
import * as charRefs from "@/utils/storage/charrefStorage";
import { illustrateInteraction } from "@/utils/conditioning/conditioningImage";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { localizedCopy, localizedProse } from "../../helpers/localeCases";

let png: Buffer;
beforeAll(async () => {
  await initializeLocalizer();
  png = await sharp({ create: { width: 1, height: 1, channels: 4, background: "white" } })
    .png()
    .toBuffer();
});
afterEach(() => mock.restore());

function createGenerationFixture(source: "personal" | "server" = "personal") {
  const context: ToolContext = {
    channel: { id: "fixture-channel" } as ToolContext["channel"],
    client: {} as Client,
    tomoriState: createPersona({ config: { imagegen_enabled: true, videogen_enabled: true } }),
    locale: "en-US",
    provider: "openrouter",
    userId: "200000000000000002",
    suppressProgressNotices: true,
  };
  const endpoint = customEndpointSchema.parse({
    connection_id: 1,
    custom_endpoint_id: 1,
    server_id: source === "server" ? context.tomoriState.server_id : null,
    user_id: source === "personal" ? 1 : null,
    capability: "image",
    api_style: "openai-compatible",
    label: "Fixture endpoint",
    model_name: "fixture/endpoint-model",
    endpoint_url: "https://endpoint.invalid/v1",
    requires_auth: false,
    extra_config: { image_modes: { txt2img: true, img2img: true } },
  });
  spyOn(credentials, "resolveCapabilityCredentials").mockImplementation(async (_server, capability) => {
    const provider = capability === "image-nai" ? "novelai" : "custom:1";
    return {
      provider,
      source,
      apiKey: "synthetic-credential",
      keyVersion: 1,
      modelId: capability === "video" ? 2 : capability === "image-nai" ? 3 : 1,
      ...(capability === "image-nai" ? {} : { customEndpoint: endpoint }),
      savedConfig: (source === "personal" ? userSavedProviderConfigSchema : savedProviderConfigSchema).parse({
        ...(source === "personal" ? { user_id: 1 } : { server_id: context.tomoriState.server_id }),
        provider,
        api_key: null,
        llm_id: null,
        diffusion_model_id: 1,
        embedding_model_id: null,
        nai_diffusion_model_id: capability === "image-nai" ? 3 : null,
        nai_preset_name: null,
      }),
    };
  });
  const custom: imageCapabilities.ImageToolModel = {
    name: "fixture/endpoint-model",
    kind: "image",
    source,
    modelId: 1,
    provider: "custom:1",
    providerLabel: "Fixture endpoint",
    purpose: "Illustrations",
    enabled: true,
    ...imageCapabilities.resolveCustomEndpointImageCapabilities(endpoint),
  };
  const novelai: imageCapabilities.ImageToolModel = {
    ...custom,
    name: "nai-diffusion-5-full",
    referenceLimit: undefined,
    kind: "image-nai",
    provider: "novelai",
    modelId: 3,
    providerLabel: "NovelAI",
    negativePrompt: true,
    imageToImage: true,
  };
  spyOn(imageCapabilities, "resolveImageToolModels").mockResolvedValue([custom, novelai]);
  spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([]);
  spyOn(llmModelRepo, "loadVideoGenerationModelById").mockResolvedValue(
    videoGenerationModelSchema.parse({ video_model_id: 2, provider: "custom:1", codename: "fixture/catalog-model" }),
  );
  const generateStandard = spyOn(dispatcher, "generateCustomImageViaEndpoint").mockImplementation(async () => ({
    imageData: png.toString("base64"),
    mimeType: "image/png",
  }));
  spyOn(comfyUi, "generateComfyUiVideoViaEndpoint").mockResolvedValue({
    videoData: Buffer.from("video"),
    mimeType: "video/mp4",
  });
  spyOn(naiModels, "resolveNaiDiffusionModel").mockResolvedValue({
    diffusionModelId: 3,
    codename: "nai-diffusion-5-full",
    source: "override",
  });
  const generate = spyOn(naiGeneration, "generateNovelAiImage").mockImplementation(async () => png);
  const send = spyOn(delivery, "sendToolMediaPost").mockResolvedValue({ id: "300000000000000003" } as Message);
  const record = spyOn(minimalNoticeBodies, "recordMinimalNoticeRef").mockResolvedValue(undefined);
  return { context, endpoint, custom, novelai, generateStandard, generate, send, record };
}

function mockMemberAvatars(
  context: ToolContext,
  avatars: Record<string, [guild: string | null, global: string | null]>,
) {
  context.guildId = "100000000000000001";
  const fetch = mock(async (id: string) => {
    if (!avatars[id]) throw new Error("Unknown Member");
    const [guild, global] = avatars[id];
    const fallback = "https://cdn.discordapp.com/embed/avatars/0.png";
    return {
      id,
      avatarURL: () => guild,
      displayAvatarURL: () => guild ?? global ?? fallback,
      user: { id, username: "Juno", avatarURL: () => global, displayAvatarURL: () => global ?? fallback },
    };
  });
  const serverAvatar = mock((): string | null => null);
  Object.assign(context.channel, {
    guild: { id: context.guildId, members: { fetch, me: { avatarURL: serverAvatar } } },
  });
  const personas = spyOn(roster, "getCachedAllPersonas").mockResolvedValue([context.tomoriState]);
  const download = spyOn(downloads, "safeDownload").mockResolvedValue({
    success: true,
    buffer: png,
    contentType: "image/png",
  });
  return { fetch, download, serverAvatar, personas };
}

it("places the actor and target in order and sends separate NovelAI character prompts without sheets", async () => {
  const { context, generateStandard, generate, novelai, record, send } = createGenerationFixture();
  const style = { name: "Ink", purpose: "Line art", prompt: "blue hatching" };
  spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([style]);
  const actor = createPersona({ persona_id: 1, physical_appearance_tags: ["red hair"] });
  const target = createPersona({ persona_id: 2, physical_appearance_tags: ["green hair"] });
  const options = { actor, target, action: "kiss", styleSnippet: style.name } as const;
  const standard = await illustrateInteraction(context, options);
  expect(standard.image?.source.model).toBe("fixture/endpoint-model");
  expect(standard?.standIn).toBeUndefined();
  const [request] = generateStandard.mock.calls[0];
  expect(request).toMatchObject({ aspectRatio: "3:2", playfulInteraction: true });
  expect(request.prompt).toMatch(/Character 1.*Character 2.*\nCharacter 1: red hair, .+\nCharacter 2: green hair, .+/);
  expect(request.prompt.split(style.prompt)).toHaveLength(2);
  expect(standard.image?.prompt).not.toContain(style.prompt);
  actor.char_ref_url = "https://example.com/actor.png";
  target.char_ref_url = "https://example.com/target.png";
  novelai.isDefault = true;
  const nai = await illustrateInteraction(context, options);
  expect(nai?.standIn).toBeUndefined();
  const [naiRequest] = generate.mock.calls[0];
  expect(naiRequest).toMatchObject({ orientation: "landscape", playfulInteraction: true });
  expect(naiRequest.references).toEqual([]);
  expect(naiRequest.characters?.[0].prompt).toMatch(/^red hair, .+, source#kiss$/);
  expect(naiRequest.characters?.[1].prompt).toMatch(/^green hair, .+, target#kiss$/);
  expect(naiRequest.prompt.split(style.prompt)).toHaveLength(2);
  expect(send).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
});

it.each([
  ["bonk", ["toy hammer", "hammer", "mallet"]],
  ["bite", ["biting another's arm", "biting neck", "biting cheek"]],
] as const)("matches %s variations across the prose and NovelAI prompts", async (action, details) => {
  const { context, generateStandard, generate, novelai } = createGenerationFixture();
  context.tomoriState.config.image_default_positive_tags = [];
  const actor = createPersona({ persona_id: 1, physical_appearance_tags: ["1girl", "red hair"] });
  const target = createPersona({ persona_id: 2, physical_appearance_tags: ["boy", "green hair"] });
  const random = spyOn(Math, "random");
  const scenes = new Set<string>();
  for (const [index, detail] of details.entries()) {
    random.mockReturnValue((index + 0.5) / details.length);
    for (const useNovelAI of [false, true]) {
      novelai.isDefault = useNovelAI;
      await illustrateInteraction(context, { actor, target, action });
    }
    const [scene] = generateStandard.mock.calls[index][0].prompt.split("\n");
    scenes.add(scene);
    const [nai] = generate.mock.calls[index];
    expect(nai.prompt).toStartWith("1girl, 1boy, ");
    expect(nai.prompt).toEndWith(`, ${detail}, ${scene}`);
    expect(nai.characters?.[0].prompt).toStartWith("girl, red hair, ");
    expect(nai.characters?.[1].prompt).toStartWith("boy, green hair, ");
  }
  expect(scenes.size).toBeGreaterThan(1);
});

it.each([
  [
    "jail",
    "arrest",
    [
      ["outdoors, sidewalk", "holding badge", "hands up, open hands"],
      ["police car, facing another", "holding another's wrist", "handcuffs, cuffed"],
      ["prison cell, from side", "holding key, locking", "in cell, behind bars, holding bars"],
    ],
    [
      ["frown, raised eyebrow", "pout"],
      ["smug", "surprised, open mouth"],
      ["one eye closed, grin", "laughing, one eye closed"],
    ],
  ],
  [
    "pardon",
    "unlocking",
    [["prison cell, opening door"], ["holding key, handcuffs"], ["padlock, cage, confetti"]],
    [
      ["smile", "smile, closed eyes"],
      ["one eye closed, grin", "laughing, closed eyes"],
      ["grin", "surprised, open mouth"],
    ],
  ],
] as const)("keeps the actor and target in order across all nine %s combinations", async (action, tag, details, expressions) => {
  const { context, generateStandard, generate, novelai } = createGenerationFixture();
  context.tomoriState.config.image_default_positive_tags = [];
  const actor = createPersona({ persona_id: 1, physical_appearance_tags: ["1girl", "red hair"] });
  const target = createPersona({ persona_id: 2, physical_appearance_tags: ["1boy", "green hair"] });
  const random = spyOn(Math, "random");
  const scenes = new Set<string>();
  const faces = new Set<string>();
  for (const [sceneIndex, [detail, actorTags, targetTags]] of details.entries()) {
    for (const [faceIndex, [first, second]] of expressions.entries()) {
      for (const useNovelAI of [false, true]) {
        novelai.isDefault = useNovelAI;
        random.mockReturnValueOnce((sceneIndex + 0.5) / 3).mockReturnValue((faceIndex + 0.5) / 3);
        await illustrateInteraction(context, { actor, target, action });
      }
      const index = sceneIndex * 3 + faceIndex;
      const [scene, actorLine, targetLine] = generateStandard.mock.calls[index][0].prompt.split("\n");
      expect(scene).toMatch(/^Character 1 .*Character 2/);
      if (action === "jail") {
        expect(scene).toMatch(/^Character 1 .*police uniform.*Character 2/);
        if (sceneIndex === 2) expect(scene).toMatch(/outside.*Character 2.*inside/);
        else expect(scene).not.toMatch(/cell|bars|jail|prison/);
      }
      expect(actorLine).toStartWith("Character 1: 1girl, red hair, ");
      expect(targetLine).toStartWith("Character 2: 1boy, green hair, ");
      scenes.add(scene);
      faces.add(`${actorLine}\n${targetLine}`);
      const [nai] = generate.mock.calls[index];
      expect(nai.prompt).toContain(`1girl, 1boy, ${tag}, ${detail}, ${scene}`);
      const uniform =
        action === "jail"
          ? "police uniform, police hat, police badge, blue shirt, collared shirt, black necktie, shoulder boards"
          : undefined;
      expect(nai.characters?.[0].prompt).toBe(
        ["girl, red hair", uniform, actorTags, first, `source#${tag}`].filter(Boolean).join(", "),
      );
      expect(nai.characters?.[1].prompt).toBe(
        ["boy, green hair", targetTags, second, `target#${tag}`].filter(Boolean).join(", "),
      );
    }
  }
  expect(scenes.size).toBe(3);
  expect(faces.size).toBe(3);
});

it("keeps a faceless officer in uniform and puts only the target behind bars", async () => {
  const { context, generateStandard, generate, novelai } = createGenerationFixture();
  context.tomoriState.config.image_default_positive_tags = [];
  const actor = createUserRow({ privacy_level: PrivacyLevel.FULL, physical_appearance_tags: ["red hair"] });
  const target = createPersona({ persona_id: 2 });
  const options = { actor, target, action: "jail" } as const;
  spyOn(Math, "random").mockReturnValue(0.95);
  expect((await illustrateInteraction(context, options))?.standIn).toBe("both");
  const [scene, officer, prisoner] = generateStandard.mock.calls[0][0].prompt.split("\n");
  expect(scene).toMatch(/^Character 1 .*police uniform/);
  expect(officer).toBe("Character 1: faceless, androgynous");
  expect(prisoner).toBe("Character 2: faceless, androgynous, grey jacket, black pants");
  novelai.isDefault = true;
  await illustrateInteraction(context, options);
  const [first, second] = generate.mock.calls[0][0].characters ?? [];
  expect(first.prompt).toStartWith("faceless, androgynous, police uniform, police hat");
  expect(first.prompt).toEndWith("holding key, locking, source#arrest");
  expect(first.prompt).not.toMatch(/red hair|grey jacket|behind bars|one eye closed/);
  expect(second.prompt).toBe(
    "faceless, androgynous, grey jacket, black pants, in cell, behind bars, holding bars, target#arrest",
  );
});

it("can vary both expressions independently of a squeeze pose", async () => {
  const { context, generate, novelai } = createGenerationFixture();
  const actor = createPersona({ persona_id: 1, physical_appearance_tags: ["girl", "red hair"] });
  const target = createPersona({ persona_id: 2, physical_appearance_tags: ["1girl", "blue hair"] });
  novelai.isDefault = true;
  const options = { actor, target, action: "squeeze" } as const;
  const random = spyOn(Math, "random").mockReturnValue(0);
  await illustrateInteraction(context, options);
  random.mockReturnValueOnce(0).mockReturnValue(0.99);
  await illustrateInteraction(context, options);
  const [[first], [second]] = generate.mock.calls;
  expect(first.prompt).toContain("2girls, squeezing, hug, ");
  expect(second.prompt).toBe(first.prompt);
  expect(second.characters?.[0].prompt).not.toBe(first.characters?.[0].prompt);
  expect(second.characters?.[1].prompt).not.toBe(first.characters?.[1].prompt);
});

it("keeps the chosen scene when a missing sheet forces a faceless stand-in", async () => {
  const { context, generateStandard } = createGenerationFixture();
  const actor = createPersona({ persona_id: 1, char_ref_url: "https://example.com/sheet.png" });
  const target = createPersona({ persona_id: 2, physical_appearance_tags: ["blue hair"] });
  const random = spyOn(Math, "random").mockReturnValue(0);
  const avatar = spyOn(avatarResolver, "resolveAvatarByIdentity").mockImplementation(async () => {
    random.mockReturnValue(0.99);
    throw new Error("missing sheet");
  });
  const illustration = await illustrateInteraction(context, { actor, target, action: "bonk" });
  expect(avatar).toHaveBeenCalledTimes(1);
  expect(illustration?.standIn).toBe("persona");
  expect(generateStandard).toHaveBeenCalledTimes(1);
  const [request] = generateStandard.mock.calls[0];
  expect(request.prompt).toContain("toy hammer");
  expect(request.prompt).toMatch(/faceless.*black pants\n/);
  expect(request.prompt).toContain("blue hair");
  expect(request.referenceImages).toBeUndefined();
});

it("prefers a server avatar for the actor and falls back to the target's global avatar", async () => {
  const { context, generateStandard } = createGenerationFixture();
  const actor = createUserRow({ user_disc_id: context.userId, privacy_level: PrivacyLevel.PARTIAL });
  const target = createUserRow({ user_disc_id: "200000000000000003" });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(target);
  const guildAvatar = "https://cdn.discordapp.com/guilds/100000000000000001/users/200000000000000002/avatars/a.png";
  const globalAvatar = "https://cdn.discordapp.com/avatars/200000000000000003/b.png";
  const { download } = mockMemberAvatars(context, {
    [actor.user_disc_id]: [guildAvatar, "https://cdn.discordapp.com/avatars/200000000000000002/c.png"],
    [target.user_disc_id]: [null, globalAvatar],
  });
  const result = await illustrateInteraction(context, { actor, target: target.user_disc_id, action: "hug" });
  expect(result.image).toBeDefined();
  expect(result.standIn).toBeUndefined();
  expect(download.mock.calls.map(([url]) => url)).toEqual([guildAvatar, globalAvatar]);
  const [request] = generateStandard.mock.calls[0];
  expect(request.referenceImages).toHaveLength(2);
  expect(request.prompt).toMatch(/Character 1: use image 1.*\nCharacter 2: use image 2/);
});

it("uses the main persona's server avatar and an Alter's own avatar when its sheet fails", async () => {
  const { context, generateStandard } = createGenerationFixture();
  const guildAvatar = "https://cdn.discordapp.com/guilds/100000000000000001/users/200000000000000004/avatars/c.png";
  const botAvatar = "https://cdn.discordapp.com/avatars/200000000000000004/d.png";
  const alterAvatar = "https://example.com/juno.png";
  const actor = context.tomoriState;
  const target = createPersona({
    persona_id: 2,
    persona_nickname: "Juno",
    is_alter: true,
    webhook_avatar_url: alterAvatar,
    char_ref_url: "data/charreferences/personas/2/juno.png",
  });
  const { download, fetch, serverAvatar, personas } = mockMemberAvatars(context, {});
  Object.assign(context.client, { user: { avatarURL: () => botAvatar } });
  serverAvatar.mockReturnValue(guildAvatar);
  personas.mockResolvedValue([actor, target]);
  const sheet = spyOn(charRefs, "loadCharRefAsBase64").mockResolvedValue(null);
  const gesture = { actor, target, action: "feed", food: "a plum" } as const;
  expect((await illustrateInteraction(context, gesture)).standIn).toBeUndefined();
  expect(sheet).toHaveBeenCalledWith(target.char_ref_url, "personas", 2);
  expect(download.mock.calls.map(([url]) => url)).toEqual([guildAvatar, alterAvatar]);
  const [request] = generateStandard.mock.calls[0];
  expect(request.referenceImages).toHaveLength(2);
  expect(request.prompt).toMatch(/Character 1: use image 1.*\nCharacter 2: use image 2/);

  serverAvatar.mockReturnValue(null);
  sheet.mockResolvedValue(png.toString("base64"));
  download.mockClear();
  await illustrateInteraction(context, gesture);
  expect(download.mock.calls.map(([url]) => url)).toEqual([botAvatar]);
  expect(generateStandard.mock.calls[1][0].referenceImages).toHaveLength(2);

  const missing = createPersona({ persona_id: 3, is_alter: true, persona_nickname: "Gale" });
  personas.mockResolvedValue([actor, missing]);
  download.mockClear();
  expect((await illustrateInteraction(context, { ...gesture, target: missing })).standIn).toBe("persona");
  expect(download.mock.calls.map(([url]) => url)).toEqual([botAvatar]);
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps the feeding scene with only a user sheet or its fallback avatar", async () => {
  const { context, generateStandard } = createGenerationFixture();
  const actor = createUserRow({
    user_disc_id: context.userId,
    char_ref_url: "data/charreferences/users/200000000000000002/juno.png",
  });
  const gesture = { actor, target: createPersona(), action: "feed", food: "a dumpling" } as const;
  const avatar = "https://cdn.discordapp.com/avatars/200000000000000002/c.png";
  const { fetch, download } = mockMemberAvatars(context, { [actor.user_disc_id]: [null, avatar] });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(actor);
  const loadSheet = spyOn(charRefs, "loadCharRefAsBase64").mockResolvedValue(png.toString("base64"));
  expect((await illustrateInteraction(context, gesture)).standIn).toBe("persona");
  expect(loadSheet).toHaveBeenCalledWith(actor.char_ref_url, "users", actor.user_disc_id);
  expect(fetch).not.toHaveBeenCalled();
  loadSheet.mockResolvedValue(null);
  expect((await illustrateInteraction(context, gesture)).standIn).toBe("persona");
  expect(download.mock.calls.map(([url]) => url)).toEqual([avatar]);
  for (const [request] of generateStandard.mock.calls) {
    expect(request.aspectRatio).toBe("3:2");
    expect(request.referenceImages).toHaveLength(1);
    expect(request.prompt).toContain(gesture.food);
    expect(request.prompt).toMatch(/Character 1: use image 1.*\nCharacter 2: faceless/);
  }
});

it.each([
  "missing",
  "no custom avatar",
  "download failed",
])("keeps the other participant's reference when the actor's avatar is unavailable (%s)", async (reason) => {
  const { context, generateStandard } = createGenerationFixture();
  const actor = createUserRow({ user_disc_id: context.userId });
  const target = createUserRow({ user_disc_id: "200000000000000003" });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(target);
  const unavailable = "https://cdn.discordapp.com/avatars/200000000000000002/c.png";
  const available = "https://cdn.discordapp.com/avatars/200000000000000003/b.png";
  const { download } = mockMemberAvatars(context, {
    ...(reason === "missing"
      ? {}
      : { [actor.user_disc_id]: [null, reason === "download failed" ? unavailable : null] }),
    [target.user_disc_id]: [null, available],
  });
  download.mockImplementation(async (url) =>
    url === unavailable ? { success: false, error: "network_error" } : { success: true, buffer: png },
  );
  const result = await illustrateInteraction(context, { actor, target: target.user_disc_id, action: "hug" });
  expect(result.standIn).toBe("user");
  expect(download.mock.calls.map(([url]) => url)).toEqual(
    reason === "download failed" ? [unavailable, available] : [available],
  );
  expect(generateStandard).toHaveBeenCalledTimes(1);
  const [request] = generateStandard.mock.calls[0];
  expect(request.referenceImages).toHaveLength(1);
  expect(request.prompt).toMatch(/Character 1: faceless.*\nCharacter 2: use image 1/);
});

it("uses the first available avatar when only one reference fits", async () => {
  const { context, custom, generateStandard } = createGenerationFixture();
  custom.referenceLimit = 1;
  const actor = createUserRow({ user_disc_id: context.userId });
  const target = createUserRow({ user_disc_id: "200000000000000003" });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(target);
  const actorAvatar = "https://cdn.discordapp.com/avatars/200000000000000002/a.png";
  const targetAvatar = "https://cdn.discordapp.com/avatars/200000000000000003/b.png";
  const avatars: Record<string, [string | null, string | null]> = {
    [actor.user_disc_id]: [null, actorAvatar],
    [target.user_disc_id]: [null, targetAvatar],
  };
  const { fetch, download } = mockMemberAvatars(context, avatars);
  const gesture = { actor, target: target.user_disc_id, action: "hug" } as const;
  await illustrateInteraction(context, gesture);
  expect(fetch.mock.calls.map(([id]) => id)).toEqual([actor.user_disc_id]);
  expect(generateStandard.mock.calls[0][0].prompt).toMatch(/Character 1: use image 1.*\nCharacter 2: faceless/);
  avatars[actor.user_disc_id] = [null, null];
  await illustrateInteraction(context, gesture);
  expect(download.mock.calls.map(([url]) => url)).toEqual([actorAvatar, targetAvatar]);
  expect(generateStandard.mock.calls[1][0].prompt).toMatch(/Character 1: faceless.*\nCharacter 2: use image 1/);
  for (const [request] of generateStandard.mock.calls) expect(request.referenceImages).toHaveLength(1);
});

it("skips avatar lookup for saved tags, full privacy, text-only models and NovelAI", async () => {
  const { context, generateStandard, generate, custom, novelai } = createGenerationFixture();
  const actor = createUserRow({ user_disc_id: context.userId, physical_appearance_tags: ["blue hair"] });
  const target = createUserRow({ user_disc_id: "200000000000000003", privacy_level: PrivacyLevel.FULL });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(target);
  const { fetch, download } = mockMemberAvatars(context, {});
  const gesture = { actor, target: target.user_disc_id, action: "hug" } as const;
  expect((await illustrateInteraction(context, gesture)).standIn).toBe("user");
  expect(generateStandard.mock.calls[0][0].prompt).toContain("blue hair");
  actor.physical_appearance_tags = [];
  custom.imageToImage = false;
  expect((await illustrateInteraction(context, gesture)).standIn).toBe("user");
  novelai.isDefault = true;
  expect((await illustrateInteraction(context, gesture)).standIn).toBe("user");
  expect(generate.mock.calls[0][0].references).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

it("checks privacy before using a member's avatar without a saved profile", async () => {
  const { context } = createGenerationFixture();
  const target = "200000000000000003";
  const actor = createPersona({ physical_appearance_tags: ["blue hair"] });
  const { fetch } = mockMemberAvatars(context, {
    [target]: [null, "https://cdn.discordapp.com/avatars/200000000000000003/b.png"],
  });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
  const privacy = spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.FULL);
  const gesture = { actor, target, action: "hug" } as const;
  expect((await illustrateInteraction(context, gesture)).standIn).toBe("user");
  expect(fetch).not.toHaveBeenCalled();
  privacy.mockResolvedValue(PrivacyLevel.MINIMAL);
  const result = await illustrateInteraction(context, gesture);
  expect(result.image).toBeDefined();
  expect(result.standIn).toBeUndefined();
  expect(fetch).toHaveBeenCalledWith(target);
});

it("still rejects an unavailable explicit avatar in ordinary image requests", async () => {
  const { context, custom, generateStandard } = createGenerationFixture();
  spyOn(avatarResolver, "resolveAvatarByIdentity").mockRejectedValue(new Error("Unknown Member"));
  const result = await new GenerateImageTool().execute(
    { model: custom.name, prompt: "portrait", references: [{ target: "Juno", source: "avatar" }] },
    context,
  );
  expect(result.success).toBe(false);
  expect(generateStandard).not.toHaveBeenCalled();
});

it("draws just the food when the only available reference fails to download", async () => {
  const { context, generateStandard } = createGenerationFixture();
  context.tomoriState.config.image_default_positive_tags = [];
  const target = createUserRow({ user_disc_id: "200000000000000003" });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(target);
  const avatar = "https://cdn.discordapp.com/guilds/100000000000000001/users/200000000000000003/avatars/b.png";
  const { download } = mockMemberAvatars(context, { [target.user_disc_id]: [avatar, null] });
  const gesture = { actor: createPersona(), target: target.user_disc_id, action: "feed", food: "a plum" } as const;
  expect((await illustrateInteraction(context, gesture)).standIn).toBe("persona");
  expect(generateStandard.mock.calls[0][0].aspectRatio).toBe("3:2");
  expect(generateStandard.mock.calls[0][0].referenceImages).toHaveLength(1);
  download.mockResolvedValue({ success: false, error: "network_error" });
  const result = await illustrateInteraction(context, gesture);
  expect(download).toHaveBeenCalledTimes(2);
  expect(result.image?.prompt).toBe(gesture.food);
  expect(result.standIn).toBeUndefined();
  const [request] = generateStandard.mock.calls[1];
  expect(request).toMatchObject({ prompt: gesture.food, aspectRatio: "1:1", playfulInteraction: true });
  expect(request.referenceImages).toBeUndefined();
});

it("draws only food on NovelAI when participants have sheets but no tags", async () => {
  const { context, generate, novelai } = createGenerationFixture();
  novelai.isDefault = true;
  context.tomoriState.config.image_default_positive_tags = [];
  const actor = createPersona({ persona_id: 1, char_ref_url: "https://example.com/actor.png" });
  const target = createPersona({ persona_id: 2, char_ref_url: "https://example.com/target.png" });
  const food = "a peach";
  const result = await illustrateInteraction(context, { actor, target, action: "feed", food });
  expect(result.standIn).toBeUndefined();
  expect(generate.mock.calls[0][0]).toMatchObject({
    prompt: food,
    orientation: "square",
    references: [],
    characters: [],
  });
});

it("ignores private appearances and keeps a feeding scene if the other participant has tags", async () => {
  const { context, generateStandard } = createGenerationFixture();
  const actor = createUserRow({
    user_disc_id: context.userId,
    privacy_level: PrivacyLevel.FULL,
    physical_appearance_tags: ["red hair"],
    char_ref_url: "data/charreferences/users/200000000000000002/juno.png",
  });
  const { fetch } = mockMemberAvatars(context, {});
  const loadSheet = spyOn(charRefs, "loadCharRefAsBase64").mockResolvedValue(png.toString("base64"));
  const target = createPersona();
  context.tomoriState.config.image_default_positive_tags = [];
  const food = "a bowl of ramen";
  const options = { actor, target, action: "feed", food } as const;
  const foodOnly = await illustrateInteraction(context, options);
  expect(foodOnly?.image).toBeDefined();
  expect(foodOnly?.standIn).toBeUndefined();
  expect(generateStandard.mock.calls[0][0]).toMatchObject({
    prompt: food,
    aspectRatio: "1:1",
    playfulInteraction: true,
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(loadSheet).not.toHaveBeenCalled();
  target.physical_appearance_tags = ["blue hair"];
  const pair = await illustrateInteraction(context, options);
  expect(pair?.standIn).toBe("user");
  const [request] = generateStandard.mock.calls[1];
  expect(request.aspectRatio).toBe("3:2");
  expect(request.prompt).toContain(food);
  expect(request.prompt).toContain("blue hair");
  expect(request.prompt).toContain("faceless, androgynous");
});

it("uses explicit, visible gender for user stand-ins and keeps full-privacy appearances out of the request", async () => {
  const { context, generateStandard, generate, novelai } = createGenerationFixture();
  context.guildId = "100000000000000001";
  context.tomoriState.config.personal_memories_enabled = true;
  const actor = createUserRow({ gender_identity: "female" });
  const target = createUserRow({ user_disc_id: "200000000000000003", gender_identity: "Male" });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(target);
  spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
  const options = { actor, target: target.user_disc_id, action: "hug" } as const;
  expect((await illustrateInteraction(context, options))?.standIn).toBe("user");
  expect(generateStandard.mock.calls[0][0].prompt).toMatch(
    /faceless female, grey jacket.*\n.*faceless male, grey jacket/,
  );
  novelai.isDefault = true;
  await illustrateInteraction(context, options);
  expect(generate.mock.calls[0][0].prompt).toContain("1girl, 1boy, hug, ");
  expect(generate.mock.calls[0][0].characters?.[1].prompt).toMatch(/^boy, faceless male, .*black pants, target#hug$/);
  novelai.isDefault = false;
  target.privacy_level = PrivacyLevel.FULL;
  target.char_ref_url = "https://example.com/private.png";
  target.physical_appearance_tags = ["private hairstyle"];
  await illustrateInteraction(context, options);
  const [request] = generateStandard.mock.calls[1];
  expect(request.prompt).toContain("faceless, androgynous");
  expect(request.prompt).not.toContain("private hairstyle");
  expect(request.referenceImages).toBeUndefined();
  novelai.isDefault = true;
  await illustrateInteraction(context, options);
  expect(generate.mock.calls[1][0].prompt).toContain("2 people, hug, ");
  expect(generate.mock.calls[1][0].characters?.[1].prompt).toStartWith("faceless, androgynous");
});

it("uses the playful defaults only for gestures and lets a command style take precedence", async () => {
  const { context, custom, novelai, generateStandard, generate } = createGenerationFixture();
  novelai.isDefault = true;
  const style = { name: "Ink", purpose: "Line art", prompt: "blue hatching", isDefault: true } as const;
  const other = { name: "Paint", purpose: "Portraits", prompt: "thick gouache" };
  spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([other, style]);
  const gesture = { actor: createUserRow(), target: createPersona(), action: "hug" } as const;
  const reserve = spyOn(imageQuota, "reserveImageQuota");
  const result = await illustrateInteraction(context, gesture);
  expect(result.image?.source.model).toBe(novelai.name);
  expect(generate.mock.calls[0][0].prompt.split(style.prompt)).toHaveLength(2);
  expect(result.image?.prompt).not.toContain(style.prompt);
  await illustrateInteraction(context, { ...gesture, styleSnippet: other.name });
  expect(generate.mock.calls[1][0].prompt).toContain(other.prompt);
  expect(generate.mock.calls[1][0].prompt).not.toContain(style.prompt);
  const ordinary = await new GenerateImageTool().execute({ model: custom.name, prompt: "a blue lake" }, context);
  expect(ordinary.success).toBe(true);
  expect(generateStandard.mock.calls[0][0].prompt).not.toContain(style.prompt);
  expect(generateStandard.mock.calls[0][0].playfulInteraction).toBeFalsy();
  expect(reserve).not.toHaveBeenCalled();
});

function mockImageQuota() {
  const reservation = {
    quotaDate: new Date().toISOString().slice(0, 10),
    userCounted: true,
    serverwidePeriodStart: null,
  };
  const reserve = spyOn(imageQuota, "reserveImageQuota").mockResolvedValue({ allowed: true, reservation });
  const release = spyOn(imageQuota, "releaseImageQuota").mockResolvedValue(undefined);
  return { reservation, reserve, release };
}

it.each([
  "image",
  "image-nai",
])("counts a server gesture image once and refunds failed generation with %s", async (kind) => {
  const { context, custom, novelai, generate, generateStandard } = createGenerationFixture("server");
  const selected = kind === "image" ? custom : novelai;
  selected.isDefault = true;
  const { reservation, reserve, release } = mockImageQuota();
  const gesture = { actor: createUserRow(), target: createPersona(), action: "hug" } as const;
  const result = await illustrateInteraction(context, gesture);
  expect(result.image?.source.model).toBe(selected.name);
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(reserve).toHaveBeenCalledWith(context.tomoriState.server_id, context.userId);
  expect(release).not.toHaveBeenCalled();
  const provider = kind === "image" ? generateStandard : generate;
  provider.mockRejectedValueOnce(new Error("provider refused generation"));
  expect(await illustrateInteraction(context, gesture)).toHaveProperty("error");
  expect(reserve).toHaveBeenCalledTimes(2);
  expect(release).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledWith(context.tomoriState.server_id, context.userId, reservation);
  reserve.mockResolvedValue({ allowed: false, reason: "user_quota_exceeded", reservation: null });
  expect(await illustrateInteraction(context, gesture)).toHaveProperty("error");
  expect(provider).toHaveBeenCalledTimes(2);
  expect(release).toHaveBeenCalledTimes(1);
});

it("localizes a missing gesture image, reports it once and refunds the server quota", async () => {
  const { context, generateStandard, custom } = createGenerationFixture("server");
  context.locale = "ja";
  const { reservation, release } = mockImageQuota();
  const report = spyOn(providerMetrics, "reportProviderFailure").mockResolvedValue(undefined);
  generateStandard.mockResolvedValueOnce({ imageData: null, mimeType: "image/png" });
  const result = await illustrateInteraction(context, {
    actor: createUserRow(),
    target: createPersona(),
    action: "hug",
  });
  if (!("error" in result)) throw new Error("Expected an error for the missing gesture image");
  expect(result.error.description).toBe(localizedCopy(context.locale, "commands.generate.image.error_no_image"));
  expect(result.error.restrictedDetail).toBeUndefined();
  expect(report).toHaveBeenCalledTimes(1);
  expect(report.mock.calls[0][0]).toMatchObject({
    errorType: "ImageGenerationFailed",
    expected: false,
    dimensions: { operation: "image-generation", provider: custom.provider },
  });
  expect(release).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledWith(context.tomoriState.server_id, context.userId, reservation);
});

it("expands a style once for each image pipeline and keeps its body out of chat history and tool results", async () => {
  const { context, custom, novelai, generateStandard, generate, record, send } = createGenerationFixture();
  const style = {
    name: "Rainy Afternoon",
    purpose: "Nostalgic scenes",
    prompt: "watercolor, {muted colors}\nSoft shadows.",
  };
  const styles = spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([style]);
  context.tomoriState.config.image_default_positive_tags = ["best quality"];
  const tool = new GenerateImageTool();
  for (const model of [custom, novelai]) {
    const result = await tool.execute(
      { prompt: "station", model: model.name, style_snippet: style.name.toLowerCase() },
      context,
    );
    expect(result.success).toBe(true);
    expect(styles).toHaveBeenLastCalledWith(context.tomoriState.server_id);
    const prompt = (model === custom ? generateStandard : generate).mock.calls.at(-1)?.[0].prompt;
    expect(prompt).toContain(`best quality, ${style.prompt}`);
    expect(prompt?.split(style.prompt)).toHaveLength(2);
    expect(prompt).toContain("station");
    const history = record.mock.calls.at(-1)?.[1];
    if (history?.kind !== "generation") throw new Error("Missing generation history");
    expect(history.prompt).toContain(style.name);
    expect(history.prompt).toContain("station");
    expect(history.prompt).not.toContain(style.prompt);
    const file = send.mock.calls.at(-1)?.[1]().files?.[0];
    if (!(file instanceof AttachmentBuilder) || !Buffer.isBuffer(file.attachment)) throw new Error("Missing PNG");
    expect(file.attachment.includes(style.name)).toBe(true);
    expect(file.attachment.includes(style.prompt)).toBe(false);
    expect(JSON.stringify(result)).not.toContain("watercolor");
  }
  styles.mockResolvedValue([]);
  const stale = await tool.execute({ prompt: "station", model: custom.name, style_snippet: style.name }, context);
  expect(stale.success).toBe(false);
  expect(stale.error).toMatch(localizedProse("en-US", "tools.generate_image.style_unavailable"));
  expect(generateStandard).toHaveBeenCalledTimes(1);
});

it("dispatches the advertised model name when a turn without images hides a same-named inpaint-only endpoint", async () => {
  const { context, custom, generateStandard } = createGenerationFixture();
  const inpaintOnly: imageCapabilities.ImageToolModel = {
    ...custom,
    provider: "custom:2",
    modelId: 4,
    textToImage: false,
    imageToImage: false,
    inpaint: true,
  };
  spyOn(imageCapabilities, "resolveImageToolModels").mockImplementation(
    async (_server, _user, _pinned, hasImages = true) => (hasImages ? [custom, inpaintOnly] : [custom]),
  );
  spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([]);
  const imageToolState = { userId: 1, hasImages: false };
  const tool = new GenerateImageTool();
  const { server_id, llm, config } = context.tomoriState;
  const assembled = await tool.assembleForContext({
    provider: "openrouter",
    state: { server_id: String(server_id), llm, config, activePersonaHasElevenlabsVoice: false, imageToolState },
  });
  const advertised = assembled?.parameters.properties.model.enum?.[0];
  expect(advertised).toBe(custom.name);
  const result = await tool.execute(
    { prompt: "station", model: advertised },
    { ...context, streamContext: { disableYouTubeProcessing: false, imageToolState } },
  );
  expect(result.success).toBe(true);
  expect(generateStandard).toHaveBeenCalledTimes(1);
});

it("returns the resolved generation provider and model independently of the chat route and notice verbosity", async () => {
  const { context, endpoint, custom, novelai, generate, send, record } = createGenerationFixture();

  for (const verbosity of ["minimal", "verbose"] as const) {
    context.tomoriState.config.tool_notice_verbosity = verbosity;
    for (const model of [custom, novelai, null]) {
      const result = model
        ? await new GenerateImageTool().execute({ prompt: "landscape", model: model.name }, context)
        : await new GenerateVideoTool().execute({ prompt: "landscape" }, context);
      expect(result.success).toBe(true);
      expect(result.data).toEqual(
        model === novelai
          ? { provider: "novelai", model: "nai-diffusion-5-full" }
          : { provider: "custom:1", model: "fixture/endpoint-model" },
      );
      expect(JSON.stringify(result)).not.toContain(endpoint.endpoint_url);
      expect(JSON.stringify(result)).not.toContain("synthetic-credential");
      const payload = send.mock.calls.at(-1)?.[1]();
      expect(payload).toBeDefined();
      const sourceCopy = localizedProse("en-US", "tools.media.generation_source_line");
      if (verbosity === "verbose") expect(JSON.stringify(payload?.components)).toMatch(sourceCopy);
      else expect(JSON.stringify(payload?.components)).not.toMatch(sourceCopy);
      expect(record).toHaveBeenLastCalledWith("300000000000000003", {
        kind: "generation",
        source: result.data,
        prompt: expect.stringContaining("landscape"),
      });
    }
  }
  const media = new MessageIdMap();
  const messageId = "300000000000000004";
  const target = media.register(messageId, "media");
  const extract = spyOn(extractor, "extractImagesFromMessage").mockResolvedValue([
    { mimeType: "image/png", data: png.toString("base64") },
  ]);
  const oversized = await new GenerateImageTool().execute(
    {
      model: custom.name,
      prompt: "Landscape",
      references: Array.from({ length: 17 }, (_, i) => ({
        target: media.register(String(310000000000000000n + BigInt(i)), "media"),
      })),
    },
    { ...context, messageIdMap: media },
  );
  expect(oversized.success).toBe(false);
  expect(extract).not.toHaveBeenCalled();
  const referenced = await new GenerateImageTool().execute(
    {
      model: novelai.name,
      prompt: "landscape",
      negative_prompt: "rain",
      characters: [{ x: "left", y: "middle", tags: "short hair", spoken_text: "春" }],
      references: [{ target, index: 2, role: "outfit" }],
    },
    { ...context, messageIdMap: media },
  );
  expect(referenced.success).toBe(true);
  expect(extract).toHaveBeenCalledWith(messageId, expect.anything(), 2);
  expect(generate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      model: novelai.name,
      prompt: expect.stringContaining("春"),
      negativePrompt: expect.stringContaining("rain"),
      references: [expect.objectContaining({ role: "outfit", data: expect.any(String) })],
      characters: [{ center: { x: 0.3, y: 0.5 }, prompt: "short hair" }],
    }),
  );
  extract.mockClear();
  const combined = await new GenerateImageTool().execute(
    {
      model: novelai.name,
      prompt: "portrait",
      references: [
        { target, role: "character" },
        { target, index: 1, role: "style" },
        { target, index: 2, role: "outfit" },
      ],
    },
    { ...context, messageIdMap: media },
  );
  expect(combined.success).toBe(true);
  expect(extract).toHaveBeenCalledTimes(2);
  expect(generate.mock.calls.at(-1)?.[0].references?.map((ref) => ref.role)).toEqual(["character_style", "outfit"]);
  extract.mockClear();
  const roles: naiGeneration.NaiImageReference["role"][] = ["character", "style", "outfit", "style"];
  const four = await new GenerateImageTool().execute(
    {
      model: novelai.name,
      prompt: "portrait",
      references: roles.map((role, i) => ({ target, index: i + 1, role })),
    },
    { ...context, messageIdMap: media },
  );
  expect(four.success).toBe(true);
  expect(extract.mock.calls.map(([id, , index]) => [id, index])).toEqual(
    [1, 2, 3, 4].map((index) => [messageId, index]),
  );
  expect(generate.mock.calls.at(-1)?.[0].references?.map((ref) => ref.role)).toEqual(roles);
});
