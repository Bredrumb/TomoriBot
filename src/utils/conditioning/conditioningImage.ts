import { GenerateImageTool } from "@/tools/functionCalls/generateImageTool";
import { imageReferenceLimit, type ImageRequest } from "@/tools/functionCalls/imageToolSchema";
import { PrivacyLevel, type TomoriState, type UserRow } from "@/types/db/schema";
import type { RestrictedDetailModal, StandardEmbedOptions } from "@/types/discord/embed";
import type { ToolContext } from "@/types/tool/interfaces";
import { getCachedBlacklistStatus, getCachedPrivacyLevel, getCachedUserRow } from "@/utils/cache/userCache";
import type { ConditioningActionKey } from "@/utils/conditioning/conditioning";
import type { GeneratedToolImage } from "@/utils/discord/generatedImageMessage";
import { usesNaiStructuredPromptFormat } from "@/utils/image/naiImageGeneration";
import { log } from "@/utils/misc/logger";

const expressions = {
  smile: { text: "smiling warmly", tags: "smile" },
  content: { text: "smiling with eyes closed", tags: "smile, closed eyes" },
  grin: { text: "grinning", tags: "grin" },
  wink: { text: "winking with a grin", tags: "one eye closed, grin" },
  smug: { text: "looking smug", tags: "smug" },
  shy: { text: "blushing with a small smile", tags: "blush, smile" },
  laugh: { text: "laughing with eyes closed", tags: "laughing, closed eyes" },
  giggle: { text: "giggling with one eye closed", tags: "laughing, one eye closed" },
  startled: { text: "gasping in surprise", tags: "surprised, open mouth" },
  pout: { text: "pouting", tags: "pout" },
  stern: { text: "frowning with one eyebrow raised", tags: "frown, raised eyebrow" },
  dizzy: { text: "looking dazed", tags: "dizzy, wavy mouth" },
  expectant: { text: "waiting with mouth open", tags: "open mouth, happy" },
  eyesClosed: { text: "eyes gently closed", tags: "closed eyes" },
};

type Expression = keyof typeof expressions;
type Choices<T> = readonly [T, T, ...T[]];

interface Gesture {
  tag: string;
  actorOutfit?: { text: string; tags: string };
  scenes: Choices<[description: string, tags: string, characterTags?: [actor: string, target: string]]>;
  expressions: Choices<[actor: Expression, target: Expression]>;
}

const gestures: Record<ConditioningActionKey, Gesture> = {
  jail: {
    tag: "arrest",
    actorOutfit: {
      text: "in a police uniform with a peaked cap, blue collared shirt and black tie",
      tags: "police uniform, police hat, police badge, blue shirt, collared shirt, black necktie, shoulder boards",
    },
    scenes: [
      [
        "flashes a badge on a sunny sidewalk. Character 2 raises both hands in mock surrender",
        "outdoors, sidewalk",
        ["holding badge", "hands up, open hands"],
      ],
      [
        "holds Character 2's wrist beside a parked police car. A single pair of toy handcuffs joins Character 2's wrists in front",
        "police car, facing another",
        ["holding another's wrist", "handcuffs, cuffed"],
      ],
      [
        "stands outside the cell on the left, turning a key in the lock. Character 2 is alone inside the cell on the right, gripping the bars",
        "prison cell, from side",
        ["holding key, locking", "in cell, behind bars, holding bars"],
      ],
    ],
    expressions: [
      ["stern", "pout"],
      ["smug", "startled"],
      ["wink", "giggle"],
    ],
  },
  pardon: {
    tag: "unlocking",
    scenes: [
      ["unlocking Character 2's cell and swinging the door wide", "prison cell, opening door"],
      ["using a tiny key to unlock the toy handcuffs on Character 2's wrists", "holding key, handcuffs"],
      ["unlocking the padlock on Character 2's oversized birdcage in a shower of confetti", "padlock, cage, confetti"],
    ],
    expressions: [
      ["smile", "content"],
      ["wink", "laugh"],
      ["grin", "startled"],
    ],
  },
  headpat: {
    tag: "headpat",
    scenes: [
      ["gently patting Character 2 on the head", "hand on another's head"],
      ["ruffling Character 2's hair with a playful headpat", "ruffling hair"],
      ["stretching out one arm to pat Character 2 on the head", "outstretched arm"],
    ],
    expressions: [
      ["smile", "content"],
      ["grin", "pout"],
      ["wink", "shy"],
    ],
  },
  hug: {
    tag: "hug",
    scenes: [
      ["hugging Character 2 face to face", "facing another"],
      ["hugging Character 2 from behind", "hug from behind"],
      ["hugging Character 2 from the side", "hug from side"],
    ],
    expressions: [
      ["content", "smile"],
      ["grin", "laugh"],
      ["smile", "shy"],
    ],
  },
  kiss: {
    tag: "kiss",
    scenes: [
      ["kissing Character 2 on the cheek", "kissing cheek"],
      ["kissing Character 2 on the forehead", "kissing forehead"],
      ["kissing Character 2 face to face", "facing another"],
    ],
    expressions: [
      ["eyesClosed", "shy"],
      ["eyesClosed", "content"],
      ["shy", "eyesClosed"],
    ],
  },
  tickle: {
    tag: "tickling",
    scenes: [
      ["tickling Character 2's sides with both hands", "motion lines"],
      ["tickling Character 2 under the chin with a feather", "feathers"],
      ["tickling Character 2 under the arms", "tickling armpits"],
    ],
    expressions: [
      ["smug", "laugh"],
      ["grin", "giggle"],
      ["wink", "laugh"],
    ],
  },
  feed: {
    tag: "feeding",
    scenes: [
      ["leaning forward to feed Character 2", "leaning forward"],
      ["reaching across the table to feed Character 2", "outstretched arm"],
      ["sitting beside Character 2 and feeding them", "from side"],
    ],
    expressions: [
      ["smile", "expectant"],
      ["wink", "shy"],
      ["grin", "startled"],
    ],
  },
  spank: {
    tag: "spanking",
    scenes: [
      ["giving Character 2 a playful spank over their clothes", "motion lines"],
      ["playfully spanking Character 2 with a fluffy pillow", "pillow"],
      ["giving Character 2 a playful spank as Character 2 looks back", "looking back"],
    ],
    expressions: [
      ["stern", "startled"],
      ["smug", "pout"],
      ["grin", "giggle"],
    ],
  },
  pinch: {
    tag: "cheek pinching",
    scenes: [
      ["pinching one of Character 2's cheeks as seen from the side", "from side"],
      ["pinching both of Character 2's cheeks face to face", "facing another"],
      ["pinching Character 2's cheek and gently tugging it", "cheek pull"],
    ],
    expressions: [
      ["smug", "pout"],
      ["grin", "startled"],
      ["stern", "giggle"],
    ],
  },
  bite: {
    tag: "biting",
    scenes: [
      ["playfully biting Character 2's arm", "biting another's arm"],
      ["playfully nibbling the side of Character 2's neck", "biting neck"],
      ["playfully biting Character 2's cheek", "biting cheek"],
    ],
    expressions: [
      ["eyesClosed", "startled"],
      ["smug", "pout"],
      ["wink", "giggle"],
    ],
  },
  squeeze: {
    tag: "squeezing",
    scenes: [
      ["squeezing Character 2 in a tight hug from behind", "hug, hug from behind"],
      ["squeezing Character 2 in a bear hug and lifting them off the ground", "hug, lifting person"],
      ["squeezing Character 2 in a tight one-armed hug", "hug, hugging with one arm"],
    ],
    expressions: [
      ["content", "startled"],
      ["grin", "laugh"],
      ["laugh", "pout"],
    ],
  },
  bonk: {
    tag: "bonk",
    scenes: [
      ["playfully bonking Character 2 on the head with a squeaky toy hammer", "toy hammer"],
      ["giving Character 2 a light cartoon bonk on the head with a steel hammer", "hammer"],
      ["bonking Character 2 on the head with an oversized wooden mallet in a slapstick gag", "mallet"],
    ],
    expressions: [
      ["stern", "dizzy"],
      ["smug", "startled"],
      ["grin", "pout"],
    ],
  },
};

function pick<T>(pool: Choices<T>): T {
  return pool[Math.floor(Math.random() * pool.length)];
}

const subjectTagPattern = /(^|, )1?(girl|boy|other)(?=,|$)/i;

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
  let avatar = !tags && context.guildId ? user?.user_disc_id : undefined;
  if (
    !profile &&
    typeof subject === "string" &&
    context.guildId &&
    (await getCachedPrivacyLevel(subject)) !== PrivacyLevel.FULL
  )
    avatar = subject;
  let subjectTag = tags?.match(subjectTagPattern)?.[2]?.toLowerCase();
  if (
    !tags &&
    user?.gender_identity &&
    user.privacy_level === PrivacyLevel.MINIMAL &&
    context.tomoriState.config.personal_memories_enabled &&
    context.guildId &&
    !(await getCachedBlacklistStatus(context.guildId, user.user_disc_id))
  ) {
    const gender = user.gender_identity.trim().toLowerCase();
    if (["male", "man", "boy"].includes(gender)) subjectTag = "boy";
    if (["female", "woman", "girl"].includes(gender)) subjectTag = "girl";
  }
  const standIn =
    subjectTag === "boy" ? "faceless male" : subjectTag === "girl" ? "faceless female" : "faceless, androgynous";
  return {
    tags,
    sheet,
    avatar,
    subjectTag,
    standIn,
    kind: persona ? ("persona" as const) : ("user" as const),
  };
}

export type InteractionImageError = Pick<StandardEmbedOptions, "descriptionKey" | "description" | "restrictedDetail">;

export type InteractionIllustration =
  | { image: GeneratedToolImage; standIn?: "user" | "persona" | "both" }
  | { image?: never; standIn?: never; error: InteractionImageError };

export async function illustrateInteraction(
  context: ToolContext,
  options: {
    actor: TomoriState | UserRow;
    target: TomoriState | string;
    action: ConditioningActionKey;
    food?: string;
    styleSnippet?: string;
  },
): Promise<InteractionIllustration> {
  if (!context.tomoriState.config.imagegen_enabled)
    return { error: { descriptionKey: "commands.generate.image.disabled_description" } };
  const { actor, target, action, food, styleSnippet: style_snippet } = options;
  try {
    let restrictedDetail: RestrictedDetailModal | undefined;
    const characters = await Promise.all([appearance(actor, context), appearance(target, context)]);
    const standIns = new Set<"user" | "persona">();
    const gesture = gestures[action];
    const [description, details, characterTags] = pick(gesture.scenes);
    const faces = pick(gesture.expressions);
    const outfit = gesture.actorOutfit ? ` ${gesture.actorOutfit.text}` : "";
    const scene = `Character 1${outfit} ${description}${action === "feed" && food ? ` ${food}` : ""}`;
    const generated = await new GenerateImageTool().generate(
      {
        build(selected, loadedTargets) {
          standIns.clear();
          const nai = selected.kind === "image-nai";
          const structured = nai && usesNaiStructuredPromptFormat(selected.name);
          const prompt = nai ? `${gesture.tag}, ${details}, ${scene}` : scene;
          const references: NonNullable<ImageRequest["references"]> = [];
          const limit = imageReferenceLimit(selected);
          if (!nai && selected.imageToImage && limit > 0 && !loadedTargets) {
            const candidates = characters.filter(({ sheet, avatar }) => sheet || avatar);
            if (candidates.length > limit) candidates.sort((a, b) => Number(!!b.sheet) - Number(!!a.sheet));
            for (const { sheet, avatar } of candidates) {
              const target = sheet ?? avatar;
              if (!target || references.some((ref) => ref.target === target)) continue;
              references.push({ target, source: sheet ? (avatar ? "auto" : "sheet") : "avatar" });
            }
          }
          const targets = loadedTargets ?? references.map((ref) => ref.target);
          if (action === "feed" && food && !targets.length && characters.every(({ tags }) => !tags)) {
            return { style_snippet, prompt: food, aspect_ratio: "1:1" };
          }
          const [first, second] = characters.map(({ tags, sheet, avatar, standIn, kind, subjectTag }, position) => {
            let identity = tags;
            const target = sheet ?? avatar;
            const index = target ? targets.indexOf(target) : -1;
            if (index >= 0) identity = [`use image ${index + 1}`, tags].filter(Boolean).join(", ");
            const uniform = position === 0 ? gesture.actorOutfit : undefined;
            if (!identity) {
              standIns.add(kind);
              identity = [structured && subjectTag, standIn, !uniform && "grey jacket, black pants"]
                .filter(Boolean)
                .join(", ");
            }
            if (structured) identity = identity.replace(subjectTagPattern, "$1$2");
            const expression = /\bfaceless\b/i.test(identity) ? undefined : expressions[faces[position]];
            return [
              identity,
              nai && uniform?.tags,
              nai && characterTags?.[position],
              nai ? expression?.tags : expression?.text,
            ]
              .filter(Boolean)
              .join(", ");
          });
          if (structured) {
            const [actorTag, targetTag] = characters.map(({ subjectTag }) => subjectTag);
            let count = "2 people";
            if (actorTag && targetTag) {
              count = actorTag === targetTag ? `2${actorTag}s` : `1${actorTag}, 1${targetTag}`;
            }
            return {
              style_snippet,
              aspect_ratio: "3:2",
              prompt: `${count}, ${prompt}`,
              characters: [
                { tags: `${first}, source#${gesture.tag}`, x: "left", y: "middle" },
                { tags: `${second}, target#${gesture.tag}`, x: "right", y: "middle" },
              ],
            };
          }
          return {
            style_snippet,
            aspect_ratio: "3:2",
            prompt: `${prompt}\nCharacter 1: ${first}\nCharacter 2: ${second}`,
            references: references.length ? references : undefined,
          };
        },
      },
      { ...context, suppressProgressNotices: true, suppressFailureNotices: true },
      (detail) => {
        restrictedDetail = detail;
      },
    );
    if (!("buffer" in generated)) {
      const description = generated.failure
        ? [generated.failure.reason, ...generated.failure.suggestedActions].join("\n\n")
        : (generated.message ?? generated.error);
      return {
        error: description
          ? { description, restrictedDetail }
          : { descriptionKey: "commands.conditioning.shared.image_unavailable", restrictedDetail },
      };
    }
    return { image: generated, standIn: standIns.size > 1 ? "both" : standIns.values().next().value };
  } catch (error) {
    if (!context.abortSignal?.aborted)
      log.warn("Could not illustrate a playful interaction", error, {
        serverId: context.tomoriState.server_id,
        metadata: { action },
      });
    return { error: { descriptionKey: "commands.conditioning.shared.image_unavailable" } };
  }
}
