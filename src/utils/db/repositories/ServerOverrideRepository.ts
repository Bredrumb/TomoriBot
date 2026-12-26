import type { TransactionSQL } from "bun";
import { pickHumanizerSettings, type HumanizerSettings } from "@/constants/humanizer";
import type { ChannelPromptMode, CooldownType, LlmRow } from "@/types/db/schema";
import { invalidateChannelContextNoteCache } from "@/utils/cache/channelContextNoteCacheStore";
import { invalidateChannelLlmCache } from "@/utils/cache/channelLlmCacheStore";
import { invalidateChannelPromptCache } from "@/utils/cache/channelPromptCacheStore";
import { invalidateWhitelistCache } from "@/utils/cache/channelWhitelistCache";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCacheStore";
import { sql } from "@/utils/db/client";

type Channel = { scope: "channel"; id: string };
type Persona = { scope: "persona"; id: number; name: string; main: boolean };
export type OverrideTarget = Channel | Persona;
type Model = Required<Pick<LlmRow, "llm_id" | "llm_codename" | "llm_provider">>;
type Cooldown = { cooldown_type: CooldownType; cooldown_length: number };
type Note = { context_note: string; context_note_depth: number };

export type ServerOverride =
  | { kind: "model"; target: OverrideTarget; model: Model }
  | { kind: "prompt"; target: Channel; mode: ChannelPromptMode; text: string }
  | { kind: "note"; target: OverrideTarget; depth: number; text: string }
  | { kind: "auto"; target: Channel; personaId: number; name: string }
  | { kind: "cooldown"; target: Channel; type: CooldownType; seconds: number }
  | { kind: "style"; target: Persona; settings: HumanizerSettings };

export interface ServerOverrides {
  guildId: string;
  serverId: number;
  mainName: string;
  model: Model | null;
  style: HumanizerSettings;
  cooldown: Cooldown;
  entries: ServerOverride[];
}

type Defaults = HumanizerSettings & Cooldown & { server_id: number; main_name: string } & (Model | { llm_id: null });

type PersonaRow = { persona_id: number; persona_nickname: string; is_alter: boolean } & (Model | { llm_id: null }) &
  (Note | { context_note: null }) &
  (HumanizerSettings | { humanizer_streaming_enabled: null });

export async function loadServerOverrides(guildId: string): Promise<ServerOverrides | null> {
  const [defaults] = await sql<Defaults[]>`
    SELECT s.server_id, p.persona_nickname AS main_name, l.llm_id, l.llm_codename, l.llm_provider,
      COALESCE(t.cooldown_type, 0) AS cooldown_type, COALESCE(t.cooldown_length, 5) AS cooldown_length,
      COALESCE(c.humanizer_streaming_enabled, true) AS humanizer_streaming_enabled,
      COALESCE(c.humanizer_pacing_enabled, false) AS humanizer_pacing_enabled,
      COALESCE(c.humanizer_sentence_split_enabled, false) AS humanizer_sentence_split_enabled,
      COALESCE(c.humanizer_lowercase_enabled, false) AS humanizer_lowercase_enabled,
      COALESCE(c.humanizer_punctuation_split_enabled, false) AS humanizer_punctuation_split_enabled
    FROM servers s
    JOIN personas p ON p.server_id = s.server_id AND NOT p.is_alter
    LEFT JOIN server_model_configs m ON m.server_id = s.server_id
    LEFT JOIN llms l ON l.llm_id = m.llm_id
    LEFT JOIN server_chat_configs c ON c.server_id = s.server_id
    LEFT JOIN server_trigger_behavior_configs t ON t.server_id = s.server_id
    WHERE s.server_disc_id = ${guildId}
  `;
  if (!defaults) return null;
  const serverId = defaults.server_id;
  type ChannelRow = { channel_disc_id: string };
  const [models, prompts, notes, assignments, cooldowns, personas] = await Promise.all([
    sql<(ChannelRow & Model)[]>`
      SELECT o.channel_disc_id, l.llm_id, l.llm_codename, l.llm_provider
      FROM channel_llm_overrides o JOIN llms l ON l.llm_id = o.llm_id
      WHERE o.server_id = ${serverId}
    `,
    sql<(ChannelRow & { channel_prompt: string; channel_prompt_mode: ChannelPromptMode })[]>`
      SELECT channel_disc_id, channel_prompt, channel_prompt_mode
      FROM channel_prompt_overrides WHERE server_id = ${serverId}
    `,
    sql<(ChannelRow & Note)[]>`
      SELECT channel_disc_id, context_note, context_note_depth
      FROM channel_context_notes WHERE server_id = ${serverId}
    `,
    sql<(ChannelRow & { persona_id: number; persona_nickname: string })[]>`
      SELECT o.channel_disc_id, p.persona_id, p.persona_nickname
      FROM server_auto_trigger_persona_overrides o
      JOIN personas p ON p.persona_id = o.persona_id AND p.server_id = o.server_id
      WHERE o.server_id = ${serverId}
    `,
    sql<(ChannelRow & Cooldown)[]>`
      SELECT channel_disc_id, cooldown_type, cooldown_length
      FROM channel_whitelist WHERE server_id = ${serverId} AND cooldown_type IS NOT NULL
    `,
    sql<PersonaRow[]>`
      SELECT p.persona_id, p.persona_nickname, p.is_alter, l.llm_id, l.llm_codename, l.llm_provider,
        n.context_note, n.context_note_depth, c.humanizer_streaming_enabled, c.humanizer_pacing_enabled,
        c.humanizer_sentence_split_enabled, c.humanizer_lowercase_enabled, c.humanizer_punctuation_split_enabled
      FROM personas p
      LEFT JOIN persona_configs c ON c.persona_id = p.persona_id
      LEFT JOIN llms l ON l.llm_id = c.llm_id
      LEFT JOIN persona_context_note_configs n ON n.persona_id = p.persona_id
      WHERE p.server_id = ${serverId}
        AND (c.llm_id IS NOT NULL OR n.context_note IS NOT NULL OR c.humanizer_streaming_enabled IS NOT NULL)
    `,
  ]);

  const entries: ServerOverride[] = [];
  const channel = (row: ChannelRow): Channel => ({ scope: "channel", id: row.channel_disc_id });
  const model = ({ llm_id, llm_codename, llm_provider }: Model): Model => ({ llm_id, llm_codename, llm_provider });
  for (const row of models) entries.push({ kind: "model", target: channel(row), model: model(row) });
  for (const row of prompts) {
    entries.push({ kind: "prompt", target: channel(row), mode: row.channel_prompt_mode, text: row.channel_prompt });
  }
  for (const row of notes) {
    entries.push({ kind: "note", target: channel(row), depth: row.context_note_depth, text: row.context_note });
  }
  for (const row of assignments) {
    entries.push({ kind: "auto", target: channel(row), personaId: row.persona_id, name: row.persona_nickname });
  }
  for (const row of cooldowns) {
    entries.push({ kind: "cooldown", target: channel(row), type: row.cooldown_type, seconds: row.cooldown_length });
  }
  for (const row of personas) {
    const target: Persona = { scope: "persona", id: row.persona_id, name: row.persona_nickname, main: !row.is_alter };
    if (row.llm_id !== null) entries.push({ kind: "model", target, model: model(row) });
    if (row.context_note !== null) {
      entries.push({ kind: "note", target, depth: row.context_note_depth, text: row.context_note });
    }
    if (row.humanizer_streaming_enabled !== null) {
      entries.push({ kind: "style", target, settings: pickHumanizerSettings(row) });
    }
  }
  return {
    serverId,
    guildId,
    mainName: defaults.main_name,
    model: defaults.llm_id === null ? null : model(defaults),
    style: pickHumanizerSettings(defaults),
    cooldown: { cooldown_type: defaults.cooldown_type, cooldown_length: defaults.cooldown_length },
    entries,
  };
}

function clearIfUnchanged(tx: TransactionSQL, serverId: number, entry: ServerOverride) {
  const { target } = entry;
  switch (entry.kind) {
    case "model":
      if (target.scope === "channel") {
        return tx`DELETE FROM channel_llm_overrides
          WHERE server_id = ${serverId} AND channel_disc_id = ${target.id} AND llm_id = ${entry.model.llm_id}`;
      }
      return tx`UPDATE persona_configs c SET llm_id = NULL FROM personas p
        WHERE p.server_id = ${serverId} AND c.persona_id = p.persona_id
          AND c.persona_id = ${target.id} AND c.llm_id = ${entry.model.llm_id}`;
    case "prompt":
      return tx`DELETE FROM channel_prompt_overrides
        WHERE server_id = ${serverId} AND channel_disc_id = ${target.id}
          AND channel_prompt = ${entry.text} AND channel_prompt_mode = ${entry.mode}`;
    case "note":
      if (target.scope === "channel") {
        return tx`DELETE FROM channel_context_notes
          WHERE server_id = ${serverId} AND channel_disc_id = ${target.id}
            AND context_note = ${entry.text} AND context_note_depth = ${entry.depth}`;
      }
      return tx`UPDATE persona_context_note_configs n SET context_note = NULL, context_note_depth = 0
        FROM personas p WHERE p.server_id = ${serverId} AND n.persona_id = p.persona_id
          AND n.persona_id = ${target.id} AND n.context_note = ${entry.text} AND n.context_note_depth = ${entry.depth}`;
    case "auto":
      return tx`DELETE FROM server_auto_trigger_persona_overrides
        WHERE server_id = ${serverId} AND channel_disc_id = ${target.id} AND persona_id = ${entry.personaId}`;
    case "cooldown":
      return tx`UPDATE channel_whitelist SET cooldown_type = NULL, cooldown_length = NULL, updated_at = NOW()
        WHERE server_id = ${serverId} AND channel_disc_id = ${target.id}
          AND cooldown_type = ${entry.type} AND cooldown_length = ${entry.seconds}`;
    case "style": {
      const s = entry.settings;
      return tx`UPDATE persona_configs c SET humanizer_streaming_enabled = NULL,
        humanizer_pacing_enabled = NULL, humanizer_sentence_split_enabled = NULL,
        humanizer_lowercase_enabled = NULL, humanizer_punctuation_split_enabled = NULL
        FROM personas p WHERE p.server_id = ${serverId} AND c.persona_id = p.persona_id AND c.persona_id = ${target.id}
          AND c.humanizer_streaming_enabled = ${s.humanizer_streaming_enabled}
          AND c.humanizer_pacing_enabled = ${s.humanizer_pacing_enabled}
          AND c.humanizer_sentence_split_enabled = ${s.humanizer_sentence_split_enabled}
          AND c.humanizer_lowercase_enabled = ${s.humanizer_lowercase_enabled}
          AND c.humanizer_punctuation_split_enabled = ${s.humanizer_punctuation_split_enabled}`;
    }
  }
}

export async function removeServerOverrides(
  { serverId, guildId }: ServerOverrides,
  entries: readonly ServerOverride[],
): Promise<boolean> {
  const changed = new Error("Override changed");
  try {
    await sql.begin(async (tx) => {
      for (const entry of entries) {
        const result = await clearIfUnchanged(tx, serverId, entry);
        if (result.count !== 1) throw changed;
      }
    });
  } catch (error) {
    if (error === changed) return false;
    throw error;
  }
  if (entries.some(({ target, kind }) => target.scope === "persona" || kind === "auto" || kind === "model")) {
    invalidateTomoriStateCache(guildId);
  }
  for (const { kind, target } of entries) {
    if (target.scope !== "channel") continue;
    if (kind === "model") invalidateChannelLlmCache(serverId, target.id);
    else if (kind === "prompt") invalidateChannelPromptCache(serverId, target.id);
    else if (kind === "note") invalidateChannelContextNoteCache(serverId, target.id);
    else if (kind === "cooldown") invalidateWhitelistCache(guildId, target.id);
  }
  return true;
}
