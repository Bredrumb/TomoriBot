import type { TomoriState } from "@/types/db/schema";
import { escapeRegExp } from "@/utils/text/processors/regexUtils";
import { classifyVoiceOverlap } from "@/utils/voice/turnCompletion";
import { isVoiceCallParticipant, resetVoiceSilenceClock, type VoiceSession } from "@/utils/voice/voiceSession";

const FOLLOW_UP_MS = 6_000;
const ANSWER_MS = 8_000;
const PEER_REPLY_LIMIT = 4;
const QUESTION = /[?？][”’"'」』）)\]]*$/u;
const CLOSING =
  /^(?:thanks(?: a lot)?|thank you(?: very much)?|bye|goodbye|ありがとう(?:ございます)?|じゃあ?ね|ばいばい)$/iu;
const QUIET =
  /^(?:(?:hey |okay )?(?:guys|both of you|everyone|you two) )?(?:stop(?: talking)?|quiet|shut up|be quiet|hold on|wait|one (?:sec|second)|give me a (?:sec|second))(?: for (?:a )?(?:sec|second|moment))?$|^(?:みんな|二人とも|ふたりとも)?(?:ちょっと)?(?:待って|まって|静かに(?:して)?|黙って|やめて|すとっぷ)$/iu;
const GROUP =
  /^(?:(?:hey|ok|okay)[, ]+)?(?:everyone|guys|go on|continue|carry on|resume)\b|\b(?:you (?:two|both|guys)|both of you)\b|[,!?] (?:guys|everyone)[.!?]*$|^(?:みんな|二人とも|ふたりとも|続けて)/iu;
const HONORIFIC = /(?:[- ](?:chan|san|kun|sama)|ちゃん|さん|くん|様)$/u;

export type VoiceAddress = "solo" | "direct" | "followup" | "undirected" | "peer" | "listen" | "quiet";

function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/^2人とも/u, "二人とも")
    .toLowerCase()
    .replace(/[ァ-ヶ]/gu, (char) => String.fromCharCode(char.charCodeAt(0) - 96))
    .replace(/[ー〜～]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function namesFor(name: string): string[] {
  const basic = normalize(name).replace(HONORIFIC, "").trim();
  const short = basic.replace(/[\s-]*\d+$/u, "").trim();
  return basic === short ? [basic] : [basic, short];
}

function withoutPunctuation(text: string): string {
  return text.replace(/[.,!?、。]/gu, "").trim();
}

function addressScore(text: string, name: string): number {
  if (!name || !/\p{L}/u.test(name)) return 0;
  const japanese = /[ぁ-ん一-龯]/u.test(name);
  const spelling = name.replace(/[ -]/gu, "");
  let best = 0;
  const pattern = Array.from(spelling, escapeRegExp).join("[ -]?");
  for (const match of text.matchAll(new RegExp(pattern, "gu"))) {
    const start = match.index;
    if (!japanese && start && /[\p{L}\p{N}]/u.test(text[start - 1])) continue;
    const end = start + match[0].length;
    const before = text.slice(0, start).trimEnd();
    const tail = text.slice(end);
    const suffix = /^(?:ちゃん|くん|さん|様|[ -]?(?:chan|san|kun|sama)\b)/u.exec(tail);
    const after = tail.slice(suffix?.[0].length ?? 0);
    if (!japanese && /^[\p{Script=Latin}\d]/u.test(after)) continue;
    const opening = /^(?:hey|hi|hello|yo|ok|okay|well|ねえ?|あの|おい)?[、,!.? ]*$/u.test(before);
    const ending = /^[.。!?、, ]*$/u.test(after);
    if (opening && (ending || /^[,、。!?]/u.test(after))) return 4;
    if (ending && /[,、!?]$/u.test(before)) best = Math.max(best, 3);
    if (japanese && /^(?:は|が|の|に|と|を|って)/u.test(after)) continue;
    if (opening && (suffix || (japanese && (spelling.length > 2 || before)))) best = Math.max(best, 2);
    if (
      !japanese &&
      spelling.length >= 3 &&
      opening &&
      !/^\s+(?:said|says|told|is|was|has|thinks|and)\b|^['’]s/u.test(after)
    ) {
      best = Math.max(best, 2);
    }
    if (
      ending &&
      spelling.length >= 3 &&
      !/(?:^| )(?:the|to|a|my|about|don't|like|ask|meet|met|introducing|for|with|is|was|see|saw|find|called|and)$/u.test(
        before,
      )
    )
      best = Math.max(best, 1);
  }
  return best;
}

export class VoiceConversation {
  private followUp?: { speakers: Set<string>; until: number; question: boolean; others: number; nudge: boolean };
  private peerReplies = 0;
  private deferToPeer = false;
  private lastBot?: string;
  private paused = false;
  private otherTurns = 0;

  constructor(private readonly session: VoiceSession) {}

  get group(): boolean {
    let listeners = 0;
    for (const id of this.session.room.members.keys()) {
      if (isVoiceCallParticipant(this.session, id) && ++listeners > 1) return true;
    }
    return false;
  }

  get peer(): string | undefined {
    const id = this.session.room.peerBotId;
    return id && isVoiceCallParticipant(this.session, id) ? id : undefined;
  }

  get canReactToPeer(): boolean {
    return !this.paused && this.peerReplies < PEER_REPLY_LIMIT && !this.deferToPeer;
  }

  get peerLeads(): boolean {
    const me = this.session.client.user?.id;
    const peer = this.peer;
    if (!peer || !me) return false;
    return this.lastBot && !this.paused ? this.lastBot === me : BigInt(me) > BigInt(peer);
  }

  decide(userId: string, raw: string, persona: TomoriState, at: number, replyingTo?: string): VoiceAddress {
    const peer = this.peer;
    const fromPeer = userId === this.session.room.peerBotId;
    if (!fromPeer && !this.group) return "solo";
    if (fromPeer && (!peer || !this.group || this.paused || this.peerReplies >= PEER_REPLY_LIMIT)) return "listen";
    const text = normalize(raw);
    const plain = withoutPunctuation(text);
    if (!fromPeer && plain && QUIET.test(plain)) return "quiet";
    const guild = this.session.client.guilds.cache.get(this.session.guildId);
    const source = this.session.clips.aliasSource;
    const own = [persona.persona_nickname, ...(persona.trigger_words ?? [])];
    const aliases = source?.name === persona.persona_nickname ? [...source.spellings] : [];
    const spokenName = normalize(persona.persona_nickname);
    if (/cke$/u.test(spokenName)) aliases.push(spokenName.slice(0, -1));
    const score = (name: string) => Math.max(...namesFor(name).map((variant) => addressScore(text, variant)));
    const self = Math.max(
      ...own.map(score),
      ...aliases.map((name) => {
        const rank = score(name);
        return rank >= 3 || /^(?:hey|hi|hello|ねえ?|おい)\b|ちゃん|くん|さん|様/u.test(text) ? rank : 0;
      }),
    );
    let other = 0;
    for (const id of this.session.room.members.keys()) {
      if (id === userId || !isVoiceCallParticipant(this.session, id)) continue;
      const name = guild?.members.cache.get(id)?.displayName;
      if (name) other = Math.max(other, score(name));
    }
    if (other && other >= self) return "listen";
    if (self) return fromPeer ? "peer" : "direct";
    if (CLOSING.test(plain)) return "listen";
    const window = this.followUp;
    const following = window?.speakers.has(userId) && at <= window.until;
    if (classifyVoiceOverlap(raw, undefined) === "backchannel" && !(following && window?.question)) return "listen";
    if (fromPeer) return this.deferToPeer ? "listen" : "peer";
    if (GROUP.test(text)) return this.peerLeads ? "listen" : "direct";
    if (this.paused) return "listen";
    if (replyingTo === userId || following) return "followup";
    return "undirected";
  }

  heard(userId: string, address: VoiceAddress, raw: string, at: number, personaName: string | undefined): boolean {
    const peer = this.session.room.peerBotId;
    if (userId === peer) {
      this.lastBot = peer;
      this.followUp = undefined;
      this.deferToPeer = false;
      if (address === "peer") this.peerReplies++;
      return false;
    }
    const text = normalize(raw);
    const groupCue = GROUP.test(text);
    const plain = withoutPunctuation(text);
    const name = personaName && normalize(personaName);
    const quiet = QUIET.test(plain) || (name && plain.startsWith(name) && QUIET.test(plain.slice(name.length).trim()));
    const reaction = classifyVoiceOverlap(raw, undefined) === "backchannel";
    const window = this.followUp;
    const following = window?.speakers.has(userId) && at <= window.until && address !== "listen" ? window : undefined;
    const pacing = this.session.nudgePacing;
    if (quiet) pacing.heard("quiet", at);
    else if (reaction && !following?.question) pacing.heard("reaction", at);
    else if (following?.nudge) pacing.heard("nudgeReply", at);
    else if (following || address === "followup") pacing.heard("followup", at);
    else pacing.heard(address === "listen" || address === "undirected" ? "side" : "direct", at);
    resetVoiceSilenceClock(this.session);
    if (address !== "listen" || groupCue) {
      if (this.paused) this.lastBot = undefined;
      this.paused = !!quiet && this.group;
      this.peerReplies = 0;
    }
    this.deferToPeer = address === "listen" && !groupCue;
    if (this.followUp) {
      if (!this.followUp.speakers.has(userId)) this.followUp.others++;
      if (this.followUp.speakers.has(userId) || this.followUp.others >= 2 || address === "quiet")
        this.followUp = undefined;
    }
    if (address === "listen") {
      if (!reaction) this.otherTurns++;
    } else this.otherTurns = 0;
    return this.otherTurns >= 2 || address === "quiet";
  }

  answered(speakers: string[], text: string, nudge = false): void {
    this.lastBot = this.peer ? this.session.client.user?.id : undefined;
    const question = QUESTION.test(text.trim());
    this.followUp = {
      speakers: new Set(speakers),
      question,
      nudge,
      until: performance.now() + (question ? ANSWER_MS : FOLLOW_UP_MS),
      others: 0,
    };
  }

  leave(id: string): void {
    this.followUp?.speakers.delete(id);
    if (id === this.session.room.peerBotId) {
      this.peerReplies = 0;
      this.deferToPeer = false;
      this.lastBot = undefined;
    }
  }
}
