import { naturalNudgeRepository } from "@/modules/natural-nudges/db/repositories";
import { getCachedMainPersona } from "@/utils/cache/tomoriStateCache";
import { log } from "@/utils/misc/logger";
import { systemContextItem } from "@/utils/text/context/systemContextItem";
import type { VoiceSession } from "@/utils/voice/voiceSession";

const OPENING = { minSeconds: 20, maxSeconds: 45, cooldownMinutes: 2 };
const PACES = [
  { afterMinutes: 5, minSeconds: 35, maxSeconds: 90, cooldownMinutes: 4 },
  { afterMinutes: 15, minSeconds: 60, maxSeconds: 180, cooldownMinutes: 7 },
  { afterMinutes: 30, minSeconds: 120, maxSeconds: 300, cooldownMinutes: 12 },
  { afterMinutes: 60, minSeconds: 240, maxSeconds: 600, cooldownMinutes: 20 },
];
const GROUP_DELAY_FACTOR = 1.75;
const ENGAGEMENT_HALF_LIFE_MS = 5 * 60_000;
const ENGAGEMENT = { reaction: 0.01, side: 0.035, direct: 0.12, followup: 0.2, nudgeReply: 0.32 };
const TALKATIVENESS = [
  { delay: 1, chance: 0 },
  { delay: 1.5, chance: 0.4 },
  { delay: 1, chance: 0.7 },
  { delay: 0.8, chance: 0.9 },
  { delay: 0.65, chance: 1 },
];

export class VoiceNudgePacing {
  private readonly startedAt = performance.now();
  private engagement = 0;
  private updatedAt = this.startedAt;
  private waitingFor?: "speech" | "address";
  private lastAttemptAt = -Infinity;
  private nextAllowedAt = 0;

  private engagementAt(now: number): number {
    return this.engagement * 2 ** (-Math.max(0, now - this.updatedAt) / ENGAGEMENT_HALF_LIFE_MS);
  }

  heard(event: keyof typeof ENGAGEMENT | "quiet", at: number): void {
    if (at < this.updatedAt) return;
    const prior = this.engagementAt(at);
    this.updatedAt = at;
    if (event === "quiet") {
      this.waitingFor = "address";
      this.engagement = 0;
      return;
    }
    if (this.waitingFor === "address" && (event === "side" || event === "reaction")) return;
    if (event !== "reaction") this.waitingFor = undefined;
    this.engagement = Math.min(1, prior + ENGAGEMENT[event]);
    this.nextAllowedAt = Math.min(this.nextAllowedAt, this.lastAttemptAt + this.pace(at).cooldownMinutes * 60_000);
  }

  private pace(now: number) {
    const age = (now - this.startedAt) / 60_000;
    const base = PACES.findLast((pace) => age >= pace.afterMinutes) ?? OPENING;
    const engagement = this.engagementAt(now);
    const adjust = (key: keyof typeof OPENING) => base[key] - (base[key] - OPENING[key]) * engagement;
    return {
      minSeconds: adjust("minSeconds"),
      maxSeconds: adjust("maxSeconds"),
      cooldownMinutes: adjust("cooldownMinutes"),
    };
  }

  delayMs(group: boolean, talkativeness: number): number | undefined {
    if (this.waitingFor) return;
    const now = performance.now();
    const { minSeconds, maxSeconds } = this.pace(now);
    const scale = 1000 * TALKATIVENESS[talkativeness].delay * (group ? GROUP_DELAY_FACTOR : 1);
    const earliest = Math.max(this.nextAllowedAt - now, minSeconds * scale);
    return Math.ceil(earliest + Math.random() * (maxSeconds - minSeconds) * scale);
  }

  attempted(): void {
    this.waitingFor = "speech";
    const now = performance.now();
    this.lastAttemptAt = now;
    this.nextAllowedAt = now + this.pace(now).cooldownMinutes * 60_000;
  }

  get revisitChance(): number {
    return 0.1 + 0.65 * this.engagementAt(performance.now());
  }
}

export async function loadVoiceNudgePersona(session: VoiceSession) {
  const room = session.room;
  try {
    const persona = await getCachedMainPersona(session.guildId);
    if (!persona?.persona_id) return;
    const configs = await naturalNudgeRepository.loadPersonaConfigs([persona.persona_id]);
    const config = configs.get(persona.persona_id);
    if (!config || room !== session.room) return;
    room.nudgeTalkativeness = config.talkativeness;
    return { personaId: persona.persona_id, name: persona.persona_nickname, talkativeness: config.talkativeness };
  } catch (error) {
    log.warn("Voice nudge settings unavailable", error, { metadata: { guildId: session.guildId } });
  }
}

export async function chooseVoiceNudge(session: VoiceSession) {
  const persona = await loadVoiceNudgePersona(session);
  if (!persona || Math.random() >= TALKATIVENESS[persona.talkativeness].chance) return;

  const revisit =
    session.history.some((entry) => entry.authorType === "user") && Math.random() < session.nudgePacing.revisitChance;
  const roll = Math.random();
  const direction = revisit
    ? "Add a fresh thought about something someone mentioned earlier in this call."
    : roll < 0.45
      ? "Bring up something you personally love or have a strong opinion about."
      : roll < 0.8
        ? "Share a passing observation or a playful hypothetical in character."
        : "Ask the room one thing you are genuinely curious about.";
  return {
    personaId: persona.personaId,
    instruction: systemContextItem([
      `${persona.name} feels like starting a conversation on their own.`,
      direction,
      "Speak casually in one or two short sentences. Avoid repeating yourself, commenting on the silence or asking a question just to get a reply.",
      "If this would interrupt the mood or you have nothing to add, output only <listen>.",
    ]),
  };
}
