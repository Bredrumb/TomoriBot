import { GenerateImageTool } from "@/tools/functionCalls/generateImageTool";
import { imageReferenceLimit, type ImageRequest } from "@/tools/functionCalls/imageToolSchema";
import { PrivacyLevel, type TomoriState, type UserRow } from "@/types/db/schema";
import type { ToolContext } from "@/types/tool/interfaces";
import { getCachedBlacklistStatus, getCachedUserRow } from "@/utils/cache/userCache";
import type { ConditioningActionKey } from "@/utils/conditioning/conditioning";
import type { GeneratedToolImage } from "@/utils/discord/generatedImageMessage";
import { usesNaiStructuredPromptFormat } from "@/utils/image/naiImageGeneration";
import { log } from "@/utils/misc/logger";

const gestures: Record<ConditioningActionKey, { description: string; tag: string }> = {
  headpat: { description: "patting Character 2 on the head", tag: "headpat" },
  hug: { description: "hugging Character 2", tag: "hug" },
  kiss: { description: "kissing Character 2", tag: "kiss" },
  tickle: { description: "tickling Character 2", tag: "tickling" },
  feed: { description: "feeding Character 2", tag: "feeding" },
  spank: { description: "playfully spanking Character 2", tag: "spanking" },
  pinch: { description: "pinching Character 2's cheek", tag: "cheek pinching" },
  bite: { description: "playfully biting Character 2's arm", tag: "biting" },
  squeeze: { description: "squeezing Character 2 in a tight hug", tag: "squeezing" },
  bonk: { description: "bonking Character 2 on the head with a toy hammer", tag: "bonk" },
};

async function appearance(subject: TomoriState | UserRow | string, context: ToolContext) {
  const profile = typeof subject === "string" ? await getCachedUserRow(subject) : subject;
  const persona = profile && "persona_nickname" in profile ? profile : null;
  const user = profile && "user_disc_id" in profile && profile.privacy_level !== PrivacyLevel.FULL ? profile : null;
  const tags = (persona ?? user)?.physical_appearance_tags
    .map((tag) => tag.trim())
    .filter(Boolean)
    .join(", ");
  const sheet =
    persona?.char_ref_url && persona.persona_id
      ? `persona:${persona.persona_id}`
      : user?.char_ref_url
        ? user.user_disc_id
        : undefined;
  let standIn = "faceless, androgynous";
  if (
    !tags &&
    user?.gender_identity &&
    user.privacy_level === PrivacyLevel.MINIMAL &&
    context.tomoriState.config.personal_memories_enabled &&
    context.guildId &&
    !(await getCachedBlacklistStatus(context.guildId, user.user_disc_id))
  ) {
    const gender = user.gender_identity.trim().toLowerCase();
    if (["male", "man", "boy"].includes(gender)) standIn = "faceless male";
    if (["female", "woman", "girl"].includes(gender)) standIn = "faceless female";
  }
  return {
    tags,
    sheet,
    standIn: `${standIn}, grey jacket, black pants`,
    kind: persona ? ("persona" as const) : ("user" as const),
  };
}

export interface InteractionIllustration {
  image: GeneratedToolImage;
  standIn?: "user" | "persona" | "both";
}

export async function illustrateInteraction(
  context: ToolContext,
  options: {
    actor: TomoriState | UserRow;
    target: TomoriState | string;
    action: ConditioningActionKey;
    food?: string;
    model?: string;
    styleSnippet?: string;
  },
): Promise<InteractionIllustration | undefined> {
  if (!context.tomoriState.config.imagegen_enabled) return;
  const { actor, target, action, food, model, styleSnippet: style_snippet } = options;
  try {
    const characters = await Promise.all([appearance(actor, context), appearance(target, context)]);
    const standIns = new Set<"user" | "persona">();
    const gesture = gestures[action];
    const generated = await new GenerateImageTool().generate(
      {
        model,
        build(selected) {
          if (action === "feed" && food && characters.every(({ tags }) => !tags)) {
            return { style_snippet, prompt: food, aspect_ratio: "1:1" };
          }
          const nai = selected.kind === "image-nai";
          const scene = `Character 1 ${gesture.description}${action === "feed" && food ? ` ${food}` : ""}`;
          const references: NonNullable<ImageRequest["references"]> = [];
          const descriptions = characters.map(({ tags, sheet, standIn, kind }) => {
            if (!nai && selected.imageToImage && sheet) {
              let index = references.findIndex(({ target }) => target === sheet);
              if (index < 0 && references.length < imageReferenceLimit(selected)) {
                index = references.push({ target: sheet, source: "sheet" }) - 1;
              }
              if (index >= 0) return [`use image ${index + 1}`, tags].filter(Boolean).join(", ");
            }
            if (!tags) standIns.add(kind);
            return tags || standIn;
          });
          const [first, second] = descriptions;
          if (nai && usesNaiStructuredPromptFormat(selected.name)) {
            return {
              style_snippet,
              aspect_ratio: "3:2",
              prompt: `2 people, ${gesture.tag}, ${scene}`,
              characters: [
                { tags: `${first}, source#${gesture.tag}`, x: "left", y: "middle" },
                { tags: `${second}, target#${gesture.tag}`, x: "right", y: "middle" },
              ],
            };
          }
          return {
            style_snippet,
            aspect_ratio: "3:2",
            prompt: `${scene}\nCharacter 1: ${first}\nCharacter 2: ${second}`,
            references: references.length ? references : undefined,
          };
        },
      },
      { ...context, suppressProgressNotices: true, suppressFailureNotices: true },
    );
    if (!("buffer" in generated)) return;
    return { image: generated, standIn: standIns.size > 1 ? "both" : standIns.values().next().value };
  } catch (error) {
    if (!context.abortSignal?.aborted)
      log.warn("Could not illustrate a playful interaction", error, {
        serverId: context.tomoriState.server_id,
        metadata: { action },
      });
    return;
  }
}
