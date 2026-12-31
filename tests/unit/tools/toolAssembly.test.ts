import { beforeAll, describe, expect, it, mock, spyOn } from "bun:test";
import { Client } from "discord.js";
import { MotionViewerTool } from "@/tools/functionCalls/motionViewerTool";
import { assembleToolsForContext } from "@/tools/assembly";
import { UseSkillTool } from "@/tools/functionCalls/useSkillTool";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import { initializeLocalizer } from "@/utils/text/localizer";
import { SERVER_SKILL_LENGTHS } from "@/types/serverSkill";
import { ManageMessageTool } from "@/tools/functionCalls/manageMessageTool";
import { ManageTaskTool } from "@/tools/functionCalls/manageTaskTool";
import { ManageLongTermMemoryTool } from "@/tools/functionCalls/manageLongTermMemoryTool";
import { applyStreamContextAvailability, getAvailableToolsForContext } from "@/tools/availability";
import { ConditioningInteractionTool } from "@/tools/functionCalls/conditioningInteractionTool";
import { CreateThreadTool } from "@/tools/functionCalls/createThreadTool";
import { useEnvSandbox } from "../../helpers/env";
import { createPersona } from "../../helpers/fixtures";
import { createGuildTextChannel } from "../../helpers/discordChannels";
import {
  DanbooruGetPostTool,
  DanbooruSearchPostsTool,
  DanbooruSearchTagsTool,
} from "@/tools/functionCalls/danbooruTools";
import {
  buildGenerateImageToolVariant,
  imageModelAliases,
  standardImagePrompt,
  unsupportedImageRequest,
} from "@/tools/functionCalls/imageToolSchema";
import { generationModelValue } from "@/utils/provider/generationModels";
import { GenerateImageTool } from "@/tools/functionCalls/generateImageTool";
import {
  type ImageToolModel,
  resolveCustomEndpointImageCapabilities,
} from "@/tools/functionCalls/generateImageToolCapabilities";
import { buildVoiceMessageToolVariant, GenerateVoiceMessageTool } from "@/tools/functionCalls/generateVoiceMessageTool";
import { buildWebSearchToolVariant, WebSearchTool } from "@/tools/webSearch/webSearchTool";
import type { SearchCategory } from "@/tools/webSearch/types";
import type {
  StreamingContext,
  Tool,
  ToolAssemblyContext,
  ToolAssemblyState,
  ToolContext,
  ToolResult,
} from "@/types/tool/interfaces";
import { customEndpointSchema, type CustomEndpointRow } from "@/types/db/schema";
import * as realSpeechEndpointResolver from "@/utils/provider/speechEndpointResolver";
import { createScopedModuleMocker } from "../../helpers/mockSurface";

const scopedMock = createScopedModuleMocker(mock, {
  "@/utils/provider/speechEndpointResolver": realSpeechEndpointResolver,
});

scopedMock.module("@/utils/provider/speechEndpointResolver", () => ({
  ...realSpeechEndpointResolver,
  resolveSpeechTargets: async () => ({
    design: null,
    clone: {
      endpoint: {
        api_style: "tts-clone",
        endpoint_url: "http://127.0.0.1:8016",
        extra_config: { voice_mode: "clone", script_markup: "plain", supports_instruct: true },
      } as unknown as CustomEndpointRow,
      apiKey: "",
    },
  }),
}));

function createAssemblyState(overrides: Partial<ToolAssemblyState> = {}): ToolAssemblyState {
  return {
    server_id: "1",
    activePersonaHasElevenlabsVoice: true,
    activePersonaVoiceDesignPrompt: null,

    activePersonaVoiceSampleId: 12,
    activePersonaVoiceSourcePriority: "design",
    video_model_id: null,
    llm: {
      llm_codename: "test-model",
      has_tools: true,
      sees_images: true,
      sees_videos: false,
      sees_youtube: false,
      supports_structoutput: true,
    },
    config: {
      emoji_usage_enabled: true,
      sticker_usage_enabled: true,
      web_search_enabled: true,
      self_teaching_enabled: true,
      manage_message_enabled: true,
      imagegen_enabled: true,
      videogen_enabled: true,
      voice_message_enabled: true,
      user_blocking_enabled: true,
      user_info_updates_enabled: true,
      thread_creation_enabled: true,
      conditioning_interactions_enabled: false,
      dice_rolling_enabled: false,
      task_management_enabled: true,
      cross_channel_messaging_enabled: true,
      danbooru_enabled: true,
      motion_viewer_enabled: true,
    },
    ...overrides,
  };
}

function createAssemblyContext(state: ToolAssemblyState = createAssemblyState()): ToolAssemblyContext {
  return {
    provider: "google",
    state,
  };
}

function createStaticTool(): Tool {
  return {
    name: "static_tool",
    description: "Static tool",
    category: "utility",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    execute: async (): Promise<ToolResult> => ({ success: true }),
    isAvailableFor: () => true,
  };
}

it("exposes optional sprite selection only for the active persona's advertised roster", () => {
  const persona = createPersona({ persona_id: 7 });
  const voice = buildVoiceMessageToolVariant(new GenerateVoiceMessageTool(), "plain");
  const interaction = new ConditioningInteractionTool();
  const thread = new CreateThreadTool();
  for (const scenario of [
    { personaSprites: undefined, enabled: false },
    { personaSprites: { personaId: 7, spriteKeys: [] }, enabled: false },
    { personaSprites: { personaId: 8, spriteKeys: ["joy"] }, enabled: false },
    { personaSprites: { personaId: 7, spriteKeys: ["joy"] }, enabled: true },
    { personaSprites: { personaId: 7, spriteKeys: ["joy"] }, impersonating: true, enabled: false },
  ]) {
    const tools = applyStreamContextAvailability({
      providerLabel: "fixture",
      provider: "google",
      builtInTools: [voice, interaction, thread],
      tomoriState: persona,
      streamContext: {
        disableYouTubeProcessing: false,
        personaSprites: scenario.personaSprites,
        deliveryMode: scenario.impersonating ? "user_impersonation" : "persona",
      },
    });
    for (const tool of tools.slice(0, 2)) {
      expect(Boolean(tool.parameters.properties.sprite)).toBe(scenario.enabled);
      expect(tool.parameters.required).not.toContain("sprite");
      expect(tool.parameters.properties.sprite?.enum).toBeUndefined();
    }
    expect(tools[2].parameters.properties.sprite).toBeUndefined();
  }
  expect(voice.parameters.properties.sprite).toBeUndefined();
  expect(interaction.parameters.properties.sprite).toBeUndefined();
});

function getEnum(tool: Tool, parameterName: string): string[] {
  const parameter = tool.parameters.properties[parameterName];
  return parameter.enum ?? [];
}

function getPropertyNames(tool: Tool): string[] {
  return Object.keys(tool.parameters.properties).sort();
}

describe("tool schema assembly", () => {
  beforeAll(initializeLocalizer);

  it("offers only skill names and purposes and rechecks bot access before using one skill per reply", async () => {
    const tool = new UseSkillTool();
    const option = { skill_id: 7, name: "Recap", purpose: "Catch up on a conversation" };
    const skill = { ...option, prompt: "Summarize {input}" };
    const streamContext: StreamingContext = { disableYouTubeProcessing: false };
    const context: ToolContext = {
      provider: "google",
      locale: "en-US",
      guildId: "guild",
      channel: createGuildTextChannel("fixture-channel", { guildId: "guild" }),
      client: new Client({ intents: [] }),
      tomoriState: createPersona({ server_id: 1 }),
      streamContext,
    };
    const options = spyOn(skillRepository, "options").mockResolvedValueOnce([]).mockResolvedValue([option]);
    const find = spyOn(skillRepository, "findByName")
      .mockResolvedValueOnce({ ...skill, purpose: "" })
      .mockResolvedValue(skill);
    try {
      expect(await tool.assembleForContext(createAssemblyContext())).toBeNull();
      const [assembled] = await assembleToolsForContext([tool], createAssemblyContext());
      expect(getEnum(assembled, "name")).toEqual([skill.name]);
      expect(assembled.parameters.properties.name.description).toContain(skill.purpose);
      const args = { name: skill.name, input: "the last game" };
      expect(
        (await tool.execute({ ...args, input: "x".repeat(SERVER_SKILL_LENGTHS.input + 1) }, context)).success,
      ).toBe(false);
      expect(find).not.toHaveBeenCalled();
      expect((await tool.execute(args, context)).success).toBe(false);
      expect(find).toHaveBeenCalledWith(context.tomoriState.server_id, skill.name);
      expect(await tool.execute(args, context)).toMatchObject({
        success: true,
        data: { name: skill.name, instructions: skill.prompt.replace("{input}", args.input) },
      });
      expect((await tool.execute(args, context)).success).toBe(false);
      expect(
        applyStreamContextAvailability({
          providerLabel: "fixture",
          provider: context.provider,
          builtInTools: [assembled],
          tomoriState: context.tomoriState,
          streamContext,
        }),
      ).toEqual([]);
    } finally {
      options.mockRestore();
      find.mockRestore();
    }
  });

  it("hides message mutations and reactions independently of text replies", () => {
    const tool = new ManageMessageTool();
    const persona = createPersona({ config: { manage_message_enabled: false, emoji_usage_enabled: false } });
    const assemble = (disableRecentMessageReplyTool = false) =>
      applyStreamContextAvailability({
        providerLabel: "fixture",
        provider: "google",
        builtInTools: [tool],
        tomoriState: persona,
        streamContext: { disableYouTubeProcessing: false, disableRecentMessageReplyTool },
      });
    const [replyOnly] = assemble();
    expect(replyOnly).toBeDefined();
    expect(getEnum(replyOnly, "action")).toEqual(["reply"]);
    expect(JSON.stringify({ description: replyOnly.description, parameters: replyOnly.parameters })).not.toMatch(
      /react|emoji|pin|edit|delete/i,
    );
    expect(assemble(true)).toEqual([]);
    expect(getEnum(tool, "action")).toEqual(["pin", "edit", "delete", "reply", "react"]);
  });

  it("offers only the actions selected by saved Deliberate Tool Mode and nudge names", () => {
    const [task, memory, message] = applyStreamContextAvailability({
      providerLabel: "fixture",
      provider: "google",
      builtInTools: [new ManageTaskTool(), new ManageLongTermMemoryTool(), new ManageMessageTool()],
      tomoriState: createPersona({ config: { self_teaching_enabled: true, emoji_usage_enabled: true } }),
      streamContext: {
        disableYouTubeProcessing: false,
        deliberateToolAllowedNames: ["create_task", "update_long_term_memory", "interact_with_recent_message"],
      },
    });
    expect(getEnum(task, "action")).toEqual(["create"]);
    expect(task.parameters.required).toContain("reminder_purpose");
    expect(task.parameters.properties.reminder_id).toBeUndefined();
    expect(getEnum(memory, "action")).toEqual(["update", "delete"]);
    expect(memory.parameters.required).toContain("memory_id");
    expect(getEnum(message, "action")).toEqual(["reply", "react"]);
    expect(message.parameters.properties.end_message_id).toBeUndefined();
  });

  it("leaves tools without an assembly hook unchanged", async () => {
    const tool = createStaticTool();

    const assembledTools = await assembleToolsForContext([tool], createAssemblyContext());

    expect(assembledTools).toHaveLength(1);
    expect(assembledTools[0]).toBe(tool);
  });

  it("assembles web_search with SearXNG categories", () => {
    const tool = buildWebSearchToolVariant(new WebSearchTool(), {
      categories: ["text", "image", "video", "news", "papers", "code", "files", "music"],
      engineLabel: "SearXNG",
    });

    expect(tool).not.toBeNull();
    expect(getEnum(tool as Tool, "category")).toEqual([
      "text",
      "image",
      "video",
      "news",
      "papers",
      "code",
      "files",
      "music",
    ]);
    expect((tool as Tool).description).not.toContain("may be unavailable");
  });

  it("assembles web_search with Brave categories", () => {
    const categories: SearchCategory[] = ["text", "image", "video", "news"];
    const tool = buildWebSearchToolVariant(new WebSearchTool(), {
      categories,
      engineLabel: "Brave Search",
    });

    expect(getEnum(tool as Tool, "category")).toEqual(categories);
  });

  it("assembles web_search with text-only fallback categories", () => {
    const tool = buildWebSearchToolVariant(new WebSearchTool(), {
      categories: ["text"],
      engineLabel: "OpenRouter Search",
    });

    expect(getEnum(tool, "category")).toEqual(["text"]);
    expect(tool.parameters.properties.category.description).toContain("Only 'text'");
  });

  const standard: ImageToolModel = {
    source: "server",
    kind: "image",
    provider: "google",
    providerLabel: "Google",
    name: "gemini-2.5-flash-image",
    modelId: 1,
    enabled: true,
    purpose: "Product mockups",
    textToImage: true,
    imageToImage: true,
    inpaint: false,
    outpaint: false,
    negativePrompt: false,
  };
  const nai: ImageToolModel = {
    ...standard,
    kind: "image-nai",
    name: "nai-diffusion-5-curated",
    provider: "novelai",
    providerLabel: "NovelAI",
    modelId: 2,
    purpose: "Anime scenes",
    negativePrompt: true,
  };
  it("keeps image and style parameters off the gesture schema for every model roster", () => {
    const interaction = new ConditioningInteractionTool();
    const editOnly = { ...standard, textToImage: false, provider: "vertex", modelId: 3 };
    const models = [editOnly, standard, nai];
    const persona = createPersona({ persona_id: 7 });
    const assemble = (choices: ImageToolModel[], allowed = [interaction.name, "generate_image"], styles = true) => {
      const image = buildGenerateImageToolVariant(
        new GenerateImageTool(),
        choices,
        styles ? [{ name: "Ink", purpose: "Line art" }] : [],
      );
      return applyStreamContextAvailability({
        providerLabel: "fixture",
        provider: "google",
        builtInTools: image ? [interaction, image] : [interaction],
        tomoriState: persona,
        streamContext: {
          disableYouTubeProcessing: false,
          deliberateToolAllowedNames: allowed,
          personaSprites: { personaId: 7, spriteKeys: ["joy"] },
        },
      })[0].parameters;
    };
    const schema = assemble(models);
    expect(schema.properties.action.enum).toEqual(expect.arrayContaining(["jail", "pardon"]));
    expect(schema.properties.hours).toBeUndefined();
    expect(Object.keys(schema.properties).sort()).toEqual(["action", "food", "reason", "sprite", "target"]);
    expect(schema.properties.sprite).toBeDefined();
    expect(schema.required).toEqual(["target", "action"]);
    expect(assemble(models, undefined, false).properties.style_snippet).toBeUndefined();
    for (const hidden of [
      assemble([]),
      assemble([editOnly]),
      assemble(models, [interaction.name]),
      interaction.parameters,
    ]) {
      expect(hidden.properties.generation_model).toBeUndefined();
      expect(hidden.properties.style_snippet).toBeUndefined();
      expect(hidden.properties.action.enum).toEqual(expect.arrayContaining(["jail", "pardon"]));
    }
  });

  it("offers style names and purposes only while snippets exist, without exposing their prompts", () => {
    const tool = new GenerateImageTool();
    const styles = [
      { name: "Rainy Afternoon", purpose: "Damp city streets", prompt: "soft watercolor, mist" },
      { name: "sunlight", purpose: "Outdoor scenes", prompt: "backlit, lens flare" },
    ];
    const schema = buildGenerateImageToolVariant(tool, [standard, nai], styles)?.parameters;
    expect(schema?.properties.style_snippet.enum).toEqual(styles.map(({ name }) => name));
    expect(schema?.required).not.toContain("style_snippet");
    for (const style of styles) {
      expect(schema?.properties.style_snippet.description).toContain(style.purpose);
      expect(JSON.stringify(schema)).not.toContain(style.prompt);
    }
    expect(buildGenerateImageToolVariant(tool, [nai], [])?.parameters.properties.style_snippet).toBeUndefined();
  });

  it("prunes image fields and advertises the checked models with their purposes", () => {
    const tool = new GenerateImageTool();
    expect(buildGenerateImageToolVariant(tool, [])).toBeNull();
    const textOnly = buildGenerateImageToolVariant(tool, [{ ...standard, provider: "zai", imageToImage: false }]);
    expect(getPropertyNames(textOnly as Tool)).toEqual(["aspect_ratio", "model", "nsfw", "prompt"]);
    const naiOnly = buildGenerateImageToolVariant(tool, [nai])?.parameters.properties;
    expect(naiOnly?.aspect_ratio).toBeDefined();
    expect(naiOnly?.orientation).toBeUndefined();
    const mixed = buildGenerateImageToolVariant(tool, [standard, nai])?.parameters;
    expect(mixed?.properties.model.enum).toEqual([standard.name, nai.name]);
    expect(mixed?.properties.model.description).toContain(nai.purpose);
    expect(mixed?.properties.model.description).toContain("Japanese");
    const v45Model = buildGenerateImageToolVariant(tool, [{ ...nai, name: "nai-diffusion-4-5-full" }])?.parameters
      .properties.model;
    expect(v45Model?.description).toContain("English");
    expect(v45Model?.description).not.toContain("Japanese");
    expect(mixed?.properties.characters).toBeDefined();
    expect(mixed?.properties.negative_prompt).toBeDefined();
    expect(mixed?.properties.edit).toBeUndefined();
    expect(mixed?.required).toContain("model");
    expect(tool.parameters.properties.characters).toBeUndefined();
    const v45 = buildGenerateImageToolVariant(tool, [{ ...nai, name: "nai-diffusion-4-5-full" }])?.parameters.properties
      .references;
    if (v45?.type !== "array" || v45.items.type !== "object") throw new Error("Missing reference schema");
    expect(v45.items.properties.role.enum).not.toContain("character_style");
    expect(v45.items.properties.role.enum).not.toContain("outfit");
    expect(v45.items.properties.role.enum).toContain("style");
  });

  it("names image models plainly and qualifies only names that collide", () => {
    const vertex: ImageToolModel = { ...standard, provider: "vertex", providerLabel: "Vertex AI", modelId: 3 };
    const labelled: ImageToolModel = {
      ...standard,
      provider: "custom:1",
      providerLabel: "Custom Endpoint: Studio",
      name: "gpt-image-2",
      modelId: 5,
    };
    const named: ImageToolModel = { ...labelled, modelId: 6 };
    const models = [standard, vertex, labelled, named, nai];
    const aliases = imageModelAliases(models);
    expect(aliases).toEqual([
      "gemini-2.5-flash-image@google",
      "gemini-2.5-flash-image@vertex",
      `gpt-image-2@${generationModelValue(labelled)}`,
      `gpt-image-2@${generationModelValue(named)}`,
      nai.name,
    ]);
    const model = buildGenerateImageToolVariant(new GenerateImageTool(), models)?.parameters.properties.model;
    expect(model?.enum).toEqual(aliases);
    for (const [index, alias] of aliases.entries())
      expect(model?.description).toContain(`${alias} (${models[index].providerLabel})`);
  });

  it("translates numbered visual cues, character placement and dialogue, while requiring native hard controls", () => {
    const request = {
      model: standard.name,
      prompt: "picnic",
      references: [
        { target: "Mirri", role: "character" as const },
        { target: "media_1", role: "outfit" as const },
      ],
      characters: [{ tags: "straw hat", x: "far-left" as const, y: "middle" as const, spoken_text: "Lunch!" }],
    };
    const prompt = standardImagePrompt(request);
    for (const part of ["1", "2", "far-left", request.characters[0].spoken_text]) expect(prompt).toContain(part);
    expect(unsupportedImageRequest(request, standard)).toBeNull();
    expect(unsupportedImageRequest({ ...request, negative_prompt: "rain" }, standard)).not.toBeNull();
    expect(unsupportedImageRequest(request, { ...standard, imageToImage: false })).not.toBeNull();
    expect(unsupportedImageRequest(request, { ...nai, name: "nai-diffusion-4-5-curated" })).not.toBeNull();
    expect(unsupportedImageRequest(request, nai)).toBeNull();
  });

  it("advertises only masked modes a custom endpoint can execute", () => {
    const endpoint = customEndpointSchema.parse({
      connection_id: 1,
      custom_endpoint_id: 1,
      server_id: 1,
      capability: "image",
      api_style: "comfyui",
      label: "Fixture workflow",
      endpoint_url: "https://endpoint.invalid",
      requires_auth: false,
      extra_config: { workflow_supports: { txt2img: true, img2img: true, inpaint: true, outpaint: false } },
    });
    const tool = new GenerateImageTool();
    const build = (config: typeof endpoint) =>
      buildGenerateImageToolVariant(tool, [
        { ...standard, provider: "custom:1", ...resolveCustomEndpointImageCapabilities(config) },
      ]);
    const edit = build(endpoint)?.parameters.properties.edit;
    if (edit?.type !== "object") throw new Error("Missing edit schema");
    expect(edit.properties.mode.enum).toEqual(["inpaint", "extend"]);
    expect(edit.properties.amount).toBeUndefined();
    expect(edit.properties.preset).toBeDefined();
    const full = build({ ...endpoint, extra_config: { workflow_supports: { inpaint: true } } })?.parameters.properties
      .edit;
    if (full?.type !== "object") throw new Error("Missing edit schema");
    expect(full.properties.mode.enum).toContain("outpaint");
    expect(full.properties.direction).toBeDefined();
    expect(full.properties.mask_threshold).toBeUndefined();
    expect(build({ ...endpoint, api_style: "openai-compatible" })?.parameters.properties.edit).toBeUndefined();
  });

  it("assembles generate_voice_message without voice-design fields by default", () => {
    const tool = buildVoiceMessageToolVariant(new GenerateVoiceMessageTool(), "plain");

    expect(getPropertyNames(tool)).toEqual(["script", "title"]);
    expect(tool.parameters.properties.script.description).toContain("Plain text only");
  });

  it("assembles generate_voice_message with voice-design instructions", () => {
    const tool = buildVoiceMessageToolVariant(new GenerateVoiceMessageTool(), "voice-design");

    expect(getPropertyNames(tool)).toEqual(["script", "title", "voice_instructions"]);
    expect(tool.description).toContain("voice design prompt");
  });

  it("assembles generate_voice_message with clone instructions when the endpoint advertises them", () => {
    const tool = buildVoiceMessageToolVariant(new GenerateVoiceMessageTool(), "plain", {
      voiceInstructionsAvailable: true,
    });

    expect(getPropertyNames(tool)).toEqual(["script", "title", "voice_instructions"]);
    expect(tool.parameters.properties.voice_instructions?.description).toContain("one-off delivery");
  });

  it("assembles clone instructions from the active endpoint capability", async () => {
    const assembled = await assembleToolsForContext([new GenerateVoiceMessageTool()], createAssemblyContext());
    const tool = assembled[0];

    expect(tool).toBeDefined();
    expect(getPropertyNames(tool as Tool)).toContain("voice_instructions");
  });
});

describe("Motion Viewer availability", () => {
  useEnvSandbox(["MAX_GIF_SIZE_MB"]);
  it("honors the host limit, server permission and chat or vision capabilities", () => {
    const state = createAssemblyState();
    const viewer = new MotionViewerTool();
    for (const [direct, vision, enabled, expected, limit = "50"] of [
      [true, undefined, true, false, "0"],
      [false, true, true, false, "0"],
      [true, undefined, true, true],
      [true, true, false, false],
      [false, true, true, true],
      [false, true, false, false],
      [false, false, true, false],
      [false, undefined, true, false],
    ] as const) {
      process.env.MAX_GIF_SIZE_MB = limit;
      const tools = getAvailableToolsForContext([viewer], "google", {
        ...state,
        llm: { ...state.llm, sees_images: direct },
        vision_llm: vision === undefined ? undefined : { sees_images: vision },
        config: { ...state.config, motion_viewer_enabled: enabled },
      });
      expect(tools.includes(viewer)).toBe(expected);
    }
  });
});

describe("Danbooru Search toggle", () => {
  const danbooruTools = (): Tool[] => [
    new DanbooruSearchTagsTool(),
    new DanbooruGetPostTool(),
    new DanbooruSearchPostsTool(),
  ];

  it("withholds every Danbooru tool from the assembled list when the toggle is off", () => {
    const names = (enabled: boolean) => {
      const state = createAssemblyState();
      return getAvailableToolsForContext(danbooruTools(), "google", {
        ...state,
        config: { ...state.config, danbooru_enabled: enabled },
      }).map((tool) => tool.name);
    };

    expect(names(true)).toEqual(danbooruTools().map((tool) => tool.name));
    expect(names(false)).toEqual([]);
  });
});
