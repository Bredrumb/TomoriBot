import { afterEach, beforeAll, describe, expect, it, mock, spyOn } from "bun:test";
import type { Client } from "discord.js";
import { GenerateImageTool, loadIdentityCharacterReference } from "@/tools/functionCalls/generateImageTool";
import { customEndpointSchema, PrivacyLevel, userSavedProviderConfigSchema } from "@/types/db/schema";
import type { ToolContext } from "@/types/tool/interfaces";
import * as mediaQuotaGate from "@/utils/quota/mediaQuotaGate";
import type { ResolvedAvatarData } from "@/utils/discord/avatarResolver";
import * as imageModels from "@/tools/functionCalls/generateImageToolCapabilities";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";

const GUILD_ID = "100000000000000001";
const USER_DISC_ID = "200000000000000002";

function personaAvatar(personaId: number): ResolvedAvatarData {
  return { sourceType: "persona", username: "Mirri", avatarUrl: "https://cdn.invalid/p.png", personaId };
}

function userAvatar(): ResolvedAvatarData {
  return { sourceType: "user", username: "Juno", avatarUrl: "https://cdn.invalid/u.png", userDiscId: USER_DISC_ID };
}

function dependencies(overrides: { personaRef?: string | null; userRef?: string | null; privacy?: PrivacyLevel }) {
  const loadReference = mock(async (url: string) => `base64:${url}`);
  return {
    loadReference,
    deps: {
      loadPersonas: async () => [createPersona({ persona_id: 7, char_ref_url: overrides.personaRef ?? null })],
      loadUser: async () =>
        createUserRow({
          user_disc_id: USER_DISC_ID,
          char_ref_url: overrides.userRef ?? null,
          privacy_level: overrides.privacy ?? PrivacyLevel.MINIMAL,
        }),
      loadReference,
    },
  };
}

describe("generate_image identity character references", () => {
  it("uses a persona's saved reference from that persona's own storage", async () => {
    const { deps, loadReference } = dependencies({ personaRef: "data/charreferences/personas/7/a.png" });

    await expect(loadIdentityCharacterReference(personaAvatar(7), GUILD_ID, deps)).resolves.toBe(
      "base64:data/charreferences/personas/7/a.png",
    );
    expect(loadReference).toHaveBeenCalledWith("data/charreferences/personas/7/a.png", "personas", 7);
  });

  it("falls back to the avatar when the persona has no saved reference", async () => {
    const { deps, loadReference } = dependencies({ personaRef: null });

    await expect(loadIdentityCharacterReference(personaAvatar(7), GUILD_ID, deps)).resolves.toBeNull();
    expect(loadReference).not.toHaveBeenCalled();
  });

  it("uses a user's saved reference keyed by their Discord ID", async () => {
    const { deps, loadReference } = dependencies({ userRef: "data/charreferences/users/200000000000000002/a.png" });

    await expect(loadIdentityCharacterReference(userAvatar(), GUILD_ID, deps)).resolves.not.toBeNull();
    expect(loadReference).toHaveBeenCalledWith(
      "data/charreferences/users/200000000000000002/a.png",
      "users",
      USER_DISC_ID,
    );
  });

  it("keeps a Full-privacy user's upload out of the generation", async () => {
    const { deps, loadReference } = dependencies({
      userRef: "data/charreferences/users/200000000000000002/a.png",
      privacy: PrivacyLevel.FULL,
    });

    await expect(loadIdentityCharacterReference(userAvatar(), GUILD_ID, deps)).resolves.toBeNull();
    expect(loadReference).not.toHaveBeenCalled();
  });
});

describe("generate_image edit target", () => {
  afterEach(() => mock.restore());

  const choice: imageModels.ImageToolModel = {
    provider: "custom:1",
    providerLabel: "ComfyUI",
    source: "personal",
    name: "fixture",
    enabled: true,
    purpose: "Editing",
    modelId: 1,
    kind: "image",
    textToImage: true,
    imageToImage: true,
    inpaint: true,
    outpaint: true,
    negativePrompt: true,
  };
  const model = choice.name;
  function createEditContext(): ToolContext {
    spyOn(imageModels, "resolveImageToolModels").mockResolvedValue([choice]);
    const messageIdMap = new MessageIdMap();
    messageIdMap.register("300000000000000001", "media");
    return {
      channel: { id: "fixture-channel" } as ToolContext["channel"],
      client: {} as Client,
      tomoriState: createPersona({ config: { imagegen_enabled: true } }),
      locale: "en-US",
      provider: "custom:1",
      userId: USER_DISC_ID,
      messageIdMap,
      internalUserId: 1,
      guildId: GUILD_ID,
      suppressProgressNotices: true,
    };
  }

  it("refuses extra references for masked edits and checks model membership before reserving quota", async () => {
    const resolveCredentials = spyOn(mediaQuotaGate, "resolveCredentialsWithMediaQuota");
    const context = createEditContext();
    const tool = new GenerateImageTool();
    for (const mode of ["inpaint", "extend", "outpaint"]) {
      const result = await tool.execute(
        { model, prompt: "hat", edit: { mode, target: "hat", media_id: "media_1" }, references: [{ target: "Mirri" }] },
        context,
      );
      expect(result.success).toBe(false);
    }
    expect((await tool.execute({ model: `${choice.name}@server`, prompt: "hat" }, context)).success).toBe(false);
    expect(resolveCredentials).not.toHaveBeenCalled();
  });

  it("rejects implicit edits and retired mode flags before reserving quota", async () => {
    const resolveCredentials = spyOn(mediaQuotaGate, "resolveCredentialsWithMediaQuota");
    const context = createEditContext();
    const tool = new GenerateImageTool();

    for (const controls of [
      { mask_prompt: "hat" },
      { outpaint_amount: "large" },
      { inpaint: true },
      { inpaint_mode: "extend" },
      { outpaint: true },
    ]) {
      const result = await tool.execute(
        { model, prompt: "Landscape", references: [{ target: "Mirri" }], ...controls },
        context,
      );
      expect(result.success).toBe(false);
    }
    expect(resolveCredentials).not.toHaveBeenCalled();
  });

  it("rejects edits when the resolved image endpoint cannot execute them", async () => {
    const context = createEditContext();
    const endpoint = customEndpointSchema.parse({
      connection_id: 1,
      custom_endpoint_id: 1,
      user_id: 1,
      capability: "image",
      api_style: "openai-compatible",
      label: "Fixture endpoint",
      endpoint_url: "https://endpoint.invalid",
      requires_auth: false,
    });
    const resolveCredentials = spyOn(mediaQuotaGate, "resolveCredentialsWithMediaQuota").mockResolvedValue({
      credentials: {
        provider: "custom:1",
        source: "personal",
        apiKey: "synthetic-credential",
        keyVersion: 1,
        modelId: 1,
        customEndpoint: endpoint,
        savedConfig: userSavedProviderConfigSchema.parse({
          user_id: 1,
          provider: "custom:1",
          api_key: null,
          llm_id: null,
          diffusion_model_id: 1,
          embedding_model_id: null,
          nai_diffusion_model_id: null,
          nai_preset_name: null,
        }),
      },
      quotaCheck: { allowed: true, reservation: null },
    });

    const result = await new GenerateImageTool().execute(
      { model, prompt: "A red hat", edit: { mode: "inpaint", target: "hat", media_id: "media_1" } },
      context,
    );

    expect(result.success).toBe(false);
    expect(resolveCredentials).toHaveBeenCalled();
    expect(resolveCredentials.mock.calls[0][7]).toEqual(choice);
  });
});

describe("generate_image NovelAI character references", () => {
  beforeAll(initializeLocalizer);
  afterEach(() => mock.restore());

  const naiModel: imageModels.ImageToolModel = {
    provider: "novelai",
    providerLabel: "NovelAI",
    source: "server",
    name: "nai-diffusion-5-full",
    enabled: true,
    purpose: "Anime",
    modelId: 1,
    kind: "image-nai",
    textToImage: true,
    imageToImage: true,
    inpaint: false,
    outpaint: false,
    negativePrompt: true,
  };

  function createNaiContext(): ToolContext {
    spyOn(imageModels, "resolveImageToolModels").mockResolvedValue([naiModel]);
    return {
      channel: { id: "fixture-channel" } as ToolContext["channel"],
      client: {} as Client,
      tomoriState: createPersona({ config: { imagegen_enabled: true } }),
      locale: "en-US",
      provider: "novelai",
      userId: USER_DISC_ID,
      internalUserId: 1,
      guildId: GUILD_ID,
      suppressProgressNotices: true,
    };
  }

  function spyOnReferenceResolution() {
    const tool = new GenerateImageTool();
    const resolveReferences = spyOn(
      tool as unknown as { resolveReferences: () => Promise<unknown> },
      "resolveReferences",
    ).mockResolvedValue({ success: false, error: "stopped after reference resolution" });
    return { tool, resolveReferences };
  }

  it("asks for one person's reference instead of sending identities NovelAI would blend", async () => {
    const context = createNaiContext();
    const { tool, resolveReferences } = spyOnReferenceResolution();

    for (const references of [
      [{ target: "Mirri" }, { target: "Juno" }],
      [{ target: "Mirri", role: "style" }, { target: "Mirri" }, { target: "Juno", role: "character" }],
    ]) {
      const result = await tool.execute({ model: naiModel.name, prompt: "2girls, park", references }, context);
      expect(result).toEqual({
        success: false,
        error: localizedCopy("en-US", "tools.generate_image.nai_identity_blend"),
      });
    }
    expect(resolveReferences).not.toHaveBeenCalled();
  });

  it("keeps several references that describe one person or only borrow style and outfit", async () => {
    const context = createNaiContext();
    const { tool, resolveReferences } = spyOnReferenceResolution();

    for (const references of [
      [
        { target: "Mirri", source: "avatar" },
        { target: "mirri", source: "sheet" },
      ],
      [{ target: "Mirri" }, { target: "Juno", role: "style" }, { target: "media_1", role: "outfit" }],
    ]) {
      await tool.execute({ model: naiModel.name, prompt: "1girl, park", references }, context);
    }
    expect(resolveReferences).toHaveBeenCalledTimes(2);
  });
});
