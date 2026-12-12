import { z } from "zod";
import { createToolVariant } from "@/tools/assembly";
import { renderServerSkill, SERVER_SKILL_LENGTHS, serverSkillInputSchema } from "@/types/serverSkill";
import {
  BaseTool,
  type Tool,
  type ToolAssemblyContext,
  type ToolContext,
  type ToolParameterSchema,
  type ToolResult,
} from "@/types/tool/interfaces";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import { log } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";

const skillArgs = z.strictObject({
  name: serverSkillInputSchema.shape.name,
  input: z.string().max(SERVER_SKILL_LENGTHS.input).optional(),
});

export class UseSkillTool extends BaseTool {
  name = "use_skill";
  description = "Load instructions for one matching server skill and follow them in your current reply.";
  category = "utility" as const;
  requiresFollowUp = true;
  requiredModelCapabilities = { has_tools: true };
  parameters: ToolParameterSchema = {
    type: "object",
    properties: {
      name: { type: "string" },
      input: {
        type: "string",
        description: `Optional user input up to ${SERVER_SKILL_LENGTHS.input} characters. Omit to use the conversation.`,
      },
    },
    required: ["name"],
  };

  async assembleForContext({ state }: ToolAssemblyContext): Promise<Tool | null> {
    const serverId = Number(state.server_id);
    if (!serverId) return null;
    const skills = await skillRepository.options(serverId);
    if (!skills.length) return null;
    return createToolVariant(this, {
      parameters: {
        ...this.parameters,
        properties: {
          ...this.parameters.properties,
          name: {
            type: "string",
            enum: skills.map(({ name }) => name),
            description: skills
              .map(({ name, purpose }) => `${JSON.stringify(name)} = ${JSON.stringify(purpose)}`)
              .join("\n"),
          },
        },
      },
    });
  }

  isAvailableForContext(_provider: string, context: ToolContext): boolean {
    return !context.isUserImpersonation && !context.streamContext?.disableSkill;
  }

  async execute(args: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    if (!context.guildId || !context.streamContext || !this.isAvailableForContext(context.provider, context)) {
      return { success: false, error: localizer(context.locale, "tools.use_skill.unavailable") };
    }
    const parsed = skillArgs.safeParse(args);
    if (!parsed.success) return { success: false, error: localizer(context.locale, "tools.use_skill.invalid_input") };

    const serverId = context.tomoriState.server_id;
    const skill = await skillRepository.findByName(serverId, parsed.data.name).catch((error) => {
      log.error("Failed to load server skill", error, { serverId });
      return null;
    });
    if (skill === null) return { success: false, error: localizer(context.locale, "tools.use_skill.read_failed") };
    if (!skill?.purpose.trim())
      return { success: false, error: localizer(context.locale, "tools.use_skill.unavailable") };
    const instructions = renderServerSkill(skill, parsed.data.input);
    if (!instructions) return { success: false, error: localizer(context.locale, "tools.use_skill.invalid_input") };
    context.streamContext.disableSkill = true;
    return { success: true, data: { name: skill.name, instructions } };
  }
}
