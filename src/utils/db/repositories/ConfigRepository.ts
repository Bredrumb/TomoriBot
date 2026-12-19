import type { SQL } from "bun";
import { presetFallbackLanguages, selectPresetsForLocale } from "@/utils/persona/presetLocale";
import type {
  ErrorContext,
  SubscriptionCapability,
  AssembledServerConfig,
  NaiPresetRow,
  LlmRow,
  ServerModelConfigRow,
  ServerChatConfigRow,
  ServerMemberPermissionsConfigRow,
  ServerCapabilitiesConfigRow,
  ServerNoticeEmbedsConfigRow,
  ServerNsfwConfigRow,
  ServerSpeechConfigRow,
  ServerAutoTriggerConfigRow,
  ServerChannelScopeConfigRow,
  ServerTriggerBehaviorConfigRow,
  ServerNovelaiImagegenConfigRow,
  ServerByokConfigRow,
  ServerMemoryConfigRow,
  ServerStmConfigRow,
  PersonaAutochRuntimeStateRow,
} from "@/types/db/schema";
import { assembledServerConfigSchema, personaAutochRuntimeStateSchema, naiPresetSchema } from "@/types/db/schema";
import type { TomoriPresetRow, SystemPromptPresetRow } from "@/types/db/schema";
import type { FallbackModelRef } from "@/types/db/schema";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCacheStore";
import type { SqlParameterArray } from "@/types/db/sqlOperations";
import { imageStyleSnippetsSchema, type ImageStyleSnippet } from "@/types/imageStyleSnippet";
import { sql, withTransientDbRetry } from "@/utils/db/client";
import { log } from "@/utils/misc/logger";
import type { IRepository } from "./IRepository";
import {
  getNovelAIProfile,
  getNovelAISamplerConfig,
  enableNovelAIPresetSamplers,
} from "@/providers/novelai/modelProfiles";
import { llmProviderRepo } from "@/utils/db/repositories";

const TEXT_ARRAY_CONFIG_COLUMNS = new Set([
  "subscription_capabilities",
  "response_review_items",
  "autoch_disc_ids",
  "crosschannel_blocklist_ids",
  "llm_disabled_params",
  "llm_stop_strings",
  "image_default_negative_tags",
  "image_default_positive_tags",
  "private_channel_ids",
  "rp_channel_ids",
  "tool_notice_hidden_keys",
]);

const JSONB_CONFIG_COLUMNS = new Set([
  "image_style_snippets",
  "response_rule_checker_ref",
  "fallback_llm_ids",
  "fallback_model_refs",
  "llm_logit_biases",
  "other_model_capabilities",
]);

function toPostgresTextArrayLiteral(values: readonly unknown[]): string {
  return `{${values.map((value) => `"${String(value).replace(/(["\\])/g, "\\$1")}"`).join(",")}}`;
}

export type ServerCapabilitiesConfigsRow = {
  response_drafting_enabled: boolean;
  emoji_usage_enabled: boolean;
  sticker_usage_enabled: boolean;
  web_search_enabled: boolean;
  manage_message_enabled: boolean;
  thread_creation_enabled: boolean;
  conditioning_interactions_enabled: boolean;
  dice_rolling_enabled: boolean;
  task_management_enabled: boolean;
  cross_channel_messaging_enabled: boolean;
  imagegen_enabled: boolean;
  danbooru_enabled: boolean;
  videogen_enabled: boolean;
  voice_message_enabled: boolean;
  user_blocking_enabled: boolean;
  time_awareness_enabled: boolean;
  tool_use_enabled: boolean;
};

export type ServerNovelaiImagegenConfigsRow = {
  nai_preset_name: string | null;
  image_style_snippets: ImageStyleSnippet[];
  image_default_positive_tags: string[];
  image_default_negative_tags: string[];
  nai_sampler: string | null;
  nai_steps: number | null;
  nai_scale: number | null;
  nai_noise_schedule: string | null;
  nai_cfg_rescale: number | null;
  nai_diffusion_model_id: number | null;
};

export type ServerNsfwConfigsRow = {
  uncensor_injection_enabled: boolean;
  uncensor_unicode_space_enabled: boolean;
  uncensor_sanitize_enabled: boolean;
};

export type ServerSpeechConfigsRow = {
  speech_design_endpoint_id: number | null;
  speech_clone_endpoint_id: number | null;
  speech_design_model_id: number | null;
  speech_clone_model_id: number | null;
  transcription_model_id: number | null;
  voice_llm_id?: number | null;
  voice_stt_connection_id?: number | null;
  voice_tts_connection_id?: number | null;
  voice_reply_speaker_turns?: number;
  voice_transcript_chat_mode: boolean;
  chatterbox_turbo_enabled: boolean;
  chatterbox_cfg_weight: number;
  chatterbox_exaggeration: number;
};

export type ServerByokConfigsRow = {
  user_byok_mode: boolean;
};

export type ConfigExportShape = {
  capabilities: ServerCapabilitiesConfigsRow | null;
  novelai_imagegen: ServerNovelaiImagegenConfigsRow | null;
  nsfw: ServerNsfwConfigsRow | null;
  speech: ServerSpeechConfigsRow | null;
  byok: ServerByokConfigsRow | null;
};

export class ConfigRepository implements IRepository<ConfigExportShape> {
  async resolveNaiPreset(model: string, presetName?: string | null): Promise<NaiPresetRow | undefined> {
    const target = getNovelAIProfile(model).samplingPresetTarget;
    if (!target) return undefined;
    const presets = await this.loadNaiPresets(target);
    return presets.find((preset) => preset.preset_name === presetName) ?? presets.find((preset) => preset.is_default);
  }
  async loadNaiPresets(target: "kayra" | "erato" | "xialong"): Promise<NaiPresetRow[]> {
    try {
      const rows = await sql`
        SELECT * FROM nai_presets
        WHERE model_target = ${target}
        ORDER BY is_default DESC, preset_name ASC
      `;

      const presets: NaiPresetRow[] = [];
      for (const row of rows) {
        const parsed = naiPresetSchema.safeParse(row);
        if (parsed.success) {
          presets.push(parsed.data);
        } else {
          log.warn(`Invalid nai_preset row for target ${target}:`, parsed.error.flatten());
        }
      }
      return presets;
    } catch (error) {
      log.error(`Error loading NAI presets for model target ${target}:`, error);
      return [];
    }
  }

  async loadPresetOptions(maxDescriptionLength?: number): Promise<Array<{ name: string; description: string }> | null> {
    try {
      const descriptionLength = maxDescriptionLength ?? 100;
      const presetRows = await sql`
        SELECT persona_preset_name, persona_preset_desc
        FROM persona_presets
        ORDER BY persona_preset_name ASC
      `;

      if (!presetRows || presetRows.length === 0) {
        log.warn("No personality presets found in the database.");
        return null;
      }

      const presetOptions = presetRows.map((row: Record<string, unknown>) => {
        const description = row.persona_preset_desc as string;
        const truncatedDescription =
          description.length > descriptionLength
            ? `${description.substring(0, descriptionLength - 3)}...`
            : description;

        return {
          name: row.persona_preset_name as string,
          description: truncatedDescription,
        };
      });

      log.info(`Found ${presetOptions.length} personality presets for selection menu.`);
      return presetOptions;
    } catch (error) {
      log.error("Error loading preset options from database:", error);
      return null;
    }
  }

  // Locale selection picks a single fallback language per NSFW side, so a locale with any preset on that side never
  // mixes in untranslated ones.
  async loadPresetRowsByLocale(locale: string, options: { nsfw: boolean }): Promise<TomoriPresetRow[] | null> {
    try {
      const rows = await sql<TomoriPresetRow[]>`
        SELECT * FROM persona_presets
        WHERE preset_language = ANY(${sql.array(presetFallbackLanguages(locale), "TEXT")})
      `;
      const presets = selectPresetsForLocale(rows, locale, options);

      if (presets.length === 0) {
        log.warn(`No personality presets found for locale '${locale}' or any fallback language.`);
        return null;
      }

      log.info(`Found ${presets.length} personality preset rows for locale '${locale}'.`);
      return presets;
    } catch (error) {
      log.error(`Error loading preset rows for locale '${locale}' from database:`, error);
      return null;
    }
  }

  async loadPresetByReference(lineageId: number, language: string): Promise<TomoriPresetRow | null> {
    const [preset] = await sql<TomoriPresetRow[]>`
      SELECT * FROM persona_presets
      WHERE preset_lineage_id = ${lineageId} AND preset_language = ${language}
      LIMIT 1
    `;
    return preset ?? null;
  }

  async loadAllPresets(): Promise<TomoriPresetRow[] | null> {
    try {
      const presets = await sql`
        SELECT * FROM persona_presets
        ORDER BY persona_preset_name ASC
      `;

      if (!presets || presets.length === 0) {
        log.warn("No personality presets found in database.");
        return null;
      }

      log.info(`Loaded ${presets.length} personality presets from database.`);
      return presets as TomoriPresetRow[];
    } catch (error) {
      log.error("Error loading all presets from database:", error);
      return null;
    }
  }

  async loadSystemPromptPresets(): Promise<SystemPromptPresetRow[] | null> {
    try {
      const presets = await sql`
        SELECT * FROM system_prompt_presets
        ORDER BY system_prompt_preset_id ASC
      `;

      if (!presets || presets.length === 0) {
        log.warn("No system prompt presets found in database.");
        return null;
      }

      log.info(`Loaded ${presets.length} system prompt presets from database.`);
      return presets as SystemPromptPresetRow[];
    } catch (error) {
      log.error("Error loading system prompt presets from database:", error);
      return null;
    }
  }

  async loadPresetByName(presetName: string): Promise<TomoriPresetRow | null> {
    try {
      const [row] = await sql`
        SELECT *
        FROM persona_presets
        WHERE persona_preset_name = ${presetName}
        LIMIT 1
      `;
      if (!row) return null;
      return row as TomoriPresetRow;
    } catch (error) {
      log.error(`Error loading preset by name "${presetName}":`, error);
      return null;
    }
  }

  async loadModelCapabilityIds(
    serverId: number,
  ): Promise<Pick<
    AssembledServerConfig,
    | "llm_id"
    | "embedding_model_id"
    | "diffusion_model_id"
    | "nai_diffusion_model_id"
    | "video_model_id"
    | "vision_llm_id"
    | "user_byok_mode"
    | "subscription_capabilities"
  > | null> {
    try {
      // LEFT JOIN secondary config tables so servers missing optional split rows still resolve.
      const [row] = await sql`
        SELECT
          smc.llm_id,
          smc.embedding_model_id,
          smc.diffusion_model_id,
          smc.video_model_id,
          smc.subscription_capabilities,
          smc.vision_llm_id,
          snai.nai_diffusion_model_id,
          sbc.user_byok_mode
        FROM server_model_configs smc
        LEFT JOIN server_novelai_imagegen_configs snai USING (server_id)
        LEFT JOIN server_byok_configs sbc USING (server_id)
        WHERE smc.server_id = ${serverId}
        LIMIT 1
      `;
      if (!row) return null;

      const parsed = assembledServerConfigSchema
        .pick({
          llm_id: true,
          embedding_model_id: true,
          diffusion_model_id: true,
          nai_diffusion_model_id: true,
          video_model_id: true,
          vision_llm_id: true,
          user_byok_mode: true,
          subscription_capabilities: true,
        })
        .safeParse(row);

      if (!parsed.success) {
        log.warn(`Failed to validate capability model IDs for server ${serverId}: ${parsed.error.message}`);
        return null;
      }
      return parsed.data;
    } catch (error) {
      log.error(`Error loading model capability IDs for server ${serverId}:`, error);
      return null;
    }
  }

  // Cache invalidation runs if any parallel write succeeds, including partial failures, because these writes are not
  // transactional.
  async applyNaiPreset(
    serverId: number,
    preset: NaiPresetRow | null,
    model: LlmRow,
    serverDiscId: string,
  ): Promise<boolean> {
    if (!model.llm_id || model.llm_provider !== "novelai") return false;
    if (preset && preset.model_target !== getNovelAIProfile(model.llm_codename).samplingPresetTarget) return false;
    const saved = await llmProviderRepo.loadSavedProviderConfig(serverId, "novelai");
    if (!saved) return false;
    const { nai_preset_name, llm_temperature, llm_top_k, llm_top_p, llm_min_p } = getNovelAISamplerConfig(
      model.llm_codename,
      preset,
    );
    const llm_disabled_params = enableNovelAIPresetSamplers(saved.llm_disabled_params);

    const [modelOk, chatOk, naiOk, savedOk] = await Promise.all([
      this.updateModelConfig(serverId, { llm_temperature, llm_disabled_params }),
      this.updateChatConfig(serverId, { llm_top_p, llm_top_k, llm_min_p }),
      this.updateNovelaiImagegenConfig(serverId, { nai_preset_name }),
      llmProviderRepo.upsertSavedProviderConfig(
        serverId,
        {
          ...saved,
          llm_id: model.llm_id,
          nai_preset_name,
          llm_temperature,
          llm_top_k,
          llm_top_p,
          llm_min_p,
          llm_disabled_params,
        },
        { serverDiscId },
      ),
    ]);

    const ok = modelOk && chatOk && naiOk && savedOk;
    if (modelOk || chatOk || naiOk || savedOk) invalidateTomoriStateCache(serverDiscId);
    return ok;
  }

  // TomoriState cache invalidation is intentionally omitted here because counter increments are hot-path writes.
  async incrementTomoriCounter(
    personaId: number,
    minThreshold: number,
    maxThreshold: number,
  ): Promise<PersonaAutochRuntimeStateRow | null> {
    try {
      const normalizedMin = Math.max(minThreshold, 0);
      const normalizedMax = Math.max(maxThreshold, normalizedMin);

      if (normalizedMin <= 0 || normalizedMax <= 0) {
        const [runtimeRow] = await sql`
          INSERT INTO persona_autoch_runtime_state (persona_id, autoch_counter, autoch_next_target)
          VALUES (${personaId}, 0, 0)
          ON CONFLICT (persona_id) DO UPDATE
            SET autoch_counter = 0, autoch_next_target = 0
          RETURNING *
        `;

        const parsed = personaAutochRuntimeStateSchema.safeParse(runtimeRow);
        return parsed.success ? parsed.data : null;
      }

      const updatedRuntime = await sql.transaction(async (tx) => {
        const [currentRuntime] = await tx`
          SELECT *
          FROM persona_autoch_runtime_state
          WHERE persona_id = ${personaId}
          FOR UPDATE
        `;

        // Row may not exist for personas created before migration 015.
        const currentCounter = (currentRuntime?.autoch_counter as number | undefined) ?? 0;
        const currentTarget = (currentRuntime?.autoch_next_target as number | undefined) ?? 0;

        const shouldStartNewCycle = currentTarget > 0 && currentCounter >= currentTarget;
        const nextTarget =
          shouldStartNewCycle || currentTarget <= 0
            ? this.rollAutochatTarget(normalizedMin, normalizedMax)
            : currentTarget;
        const nextCounter = shouldStartNewCycle ? 1 : currentCounter + 1;

        const [updatedRow] = await tx`
          INSERT INTO persona_autoch_runtime_state (persona_id, autoch_counter, autoch_next_target)
          VALUES (${personaId}, ${nextCounter}, ${nextTarget})
          ON CONFLICT (persona_id) DO UPDATE
            SET autoch_counter = ${nextCounter}, autoch_next_target = ${nextTarget}
          RETURNING *
        `;

        return updatedRow ?? null;
      });

      if (!updatedRuntime) {
        const context: ErrorContext = {
          personaId,
          errorType: "DatabaseUpdateError",
          metadata: {
            operation: "incrementTomoriCounter",
            minThreshold: normalizedMin,
            maxThreshold: normalizedMax,
          },
        };

        await log.error(
          `Failed to increment auto-chat counter for Tomori ${personaId}`,
          new Error("Runtime state upsert returned no rows"),
          context,
        );
        return null;
      }

      const parsedRuntime = personaAutochRuntimeStateSchema.safeParse(updatedRuntime);
      if (!parsedRuntime.success) {
        const context: ErrorContext = {
          personaId,
          errorType: "SchemaValidationError",
          metadata: {
            operation: "incrementTomoriCounter",
            validationErrors: parsedRuntime.error.flatten(),
          },
        };

        await log.error("Failed to validate autochat runtime state after counter update", parsedRuntime.error, context);
        return null;
      }

      return parsedRuntime.data;
    } catch (error) {
      const context: ErrorContext = {
        personaId,
        errorType: "DatabaseOperationError",
        metadata: {
          operation: "incrementTomoriCounter",
          minThreshold,
          maxThreshold,
        },
      };

      await log.error(`Error incrementing auto counter for Tomori ${personaId}`, error, context);
      return null;
    }
  }

  // Sentinel threshold 0 means always-reply, and maxThreshold must stay >= threshold so the auto-chat cycle range
  // stays valid.
  async setAutoChatThreshold(
    serverId: number,
    personaId: number,
    threshold: number,
    maxThreshold: number,
    nextTarget: number,
  ): Promise<PersonaAutochRuntimeStateRow | null> {
    try {
      const result = await sql.transaction(async (tx) => {
        await tx`
          INSERT INTO server_auto_trigger_configs (server_id, autoch_threshold, autoch_threshold_max)
          VALUES (${serverId}, ${threshold}, ${maxThreshold})
          ON CONFLICT (server_id) DO UPDATE SET
            autoch_threshold = EXCLUDED.autoch_threshold,
            autoch_threshold_max = EXCLUDED.autoch_threshold_max
        `;

        const [runtimeRow] = await tx`
          INSERT INTO persona_autoch_runtime_state (persona_id, autoch_counter, autoch_next_target)
          VALUES (${personaId}, 0, ${nextTarget})
          ON CONFLICT (persona_id) DO UPDATE
            SET autoch_counter = 0,
                autoch_next_target = EXCLUDED.autoch_next_target
          RETURNING *
        `;

        return runtimeRow ?? null;
      });

      if (!result) {
        const context: ErrorContext = {
          serverId,
          personaId: personaId,
          errorType: "DatabaseUpdateError",
          metadata: {
            operation: "setAutoChatThreshold",
            threshold,
            maxThreshold,
            nextTarget,
          },
        };
        await log.error(
          `Auto-chat threshold update returned no runtime row for server ${serverId}`,
          new Error("Runtime state upsert returned no rows"),
          context,
        );
        return null;
      }

      const parsed = personaAutochRuntimeStateSchema.safeParse(result);
      if (!parsed.success) {
        const context: ErrorContext = {
          serverId,
          personaId: personaId,
          errorType: "SchemaValidationError",
          metadata: {
            operation: "setAutoChatThreshold",
            validationErrors: parsed.error.flatten(),
          },
        };
        await log.error("Failed to validate runtime state after threshold reset", parsed.error, context);
        return null;
      }

      return parsed.data;
    } catch (error) {
      const context: ErrorContext = {
        serverId,
        personaId: personaId,
        errorType: "DatabaseOperationError",
        metadata: {
          operation: "setAutoChatThreshold",
          threshold,
          maxThreshold,
          nextTarget,
        },
      };
      await log.error(`Error setting auto-chat threshold for server ${serverId}`, error, context);
      return null;
    }
  }

  async setFallbackLlms(serverId: number, llmIds: number[], serverDiscId: string): Promise<boolean> {
    const ok = await this.setFallbackLlmRows(serverId, llmIds);
    if (ok) invalidateTomoriStateCache(serverDiscId);
    return ok;
  }

  async setFallbackModelRefs(serverId: number, refs: FallbackModelRef[], serverDiscId: string): Promise<boolean> {
    const ok = await this.setFallbackModelRefRows(serverId, refs);
    if (ok) invalidateTomoriStateCache(serverDiscId);
    return ok;
  }

  async updateModelConfig(
    serverId: number,
    patch: Partial<ServerModelConfigRow>,
    credentialProvider?: string,
  ): Promise<boolean> {
    const columns = {
      llm_id: "text",
      embedding_model_id: "embedding",
      diffusion_model_id: "image",
      video_model_id: "video",
      vision_llm_id: "vision",
    } as const;
    const selections = Object.entries(columns).flatMap(([column, capability]) =>
      patch[column as keyof typeof columns] !== undefined ? [capability] : [],
    );
    return this.executeUpdate("server_model_configs", serverId, patch, sql, {
      selections,
      subscription: credentialProvider === "supporter",
    });
  }

  async updateChatConfig(
    serverId: number,
    patch: Partial<ServerChatConfigRow>,
    credentialProvider?: string,
  ): Promise<boolean> {
    if (patch.response_reviewer_llm_id === undefined) return this.executeUpdate("server_chat_configs", serverId, patch);
    try {
      return await sql.begin(async (tx) => {
        const updated = await this.executeUpdate("server_chat_configs", serverId, patch, tx);
        if (!updated) throw new Error("Reviewer selection write failed");
        const result = await tx`
          UPDATE server_model_configs SET subscription_capabilities =
            array_remove(subscription_capabilities, 'reviewer') ||
            ${sql.array(credentialProvider === "supporter" && patch.response_reviewer_llm_id !== null ? ["reviewer"] : [], "text")}
          WHERE server_id = ${serverId} RETURNING server_id
        `;
        if (result.length === 0) throw new Error("Reviewer credential selection write failed");
        return true;
      });
    } catch (error) {
      log.error("Failed to update reviewer selection", error, { serverId });
      return false;
    }
  }

  async updateCapabilitiesConfig(serverId: number, patch: Partial<ServerCapabilitiesConfigRow>): Promise<boolean> {
    return this.executeUpdate("server_capabilities_configs", serverId, patch);
  }

  async updateMemberPermissionsConfig(
    serverId: number,
    patch: Partial<ServerMemberPermissionsConfigRow>,
  ): Promise<boolean> {
    return this.executeUpdate("server_member_permissions_configs", serverId, patch);
  }

  async updateCapabilitiesAndMemberPermissionsConfig(
    serverId: number,
    patch: {
      capabilities?: Partial<ServerCapabilitiesConfigRow>;
      memberPermissions?: Partial<ServerMemberPermissionsConfigRow>;
    },
  ): Promise<boolean> {
    const capabilitiesPatch = patch.capabilities ?? {};
    const memberPermissionsPatch = patch.memberPermissions ?? {};
    const hasCapabilitiesPatch = Object.values(capabilitiesPatch).some((value) => value !== undefined);
    const hasMemberPermissionsPatch = Object.values(memberPermissionsPatch).some((value) => value !== undefined);

    if (!hasCapabilitiesPatch && !hasMemberPermissionsPatch) return false;

    try {
      await sql.begin(async (tx: SQL) => {
        if (hasMemberPermissionsPatch) {
          const updated = await this.executeUpdate(
            "server_member_permissions_configs",
            serverId,
            memberPermissionsPatch,
            tx,
          );
          if (!updated) {
            throw new Error(`server_member_permissions_configs row not found for server_id ${serverId}`);
          }
        }

        if (hasCapabilitiesPatch) {
          const updated = await this.executeUpdate("server_capabilities_configs", serverId, capabilitiesPatch, tx);
          if (!updated) {
            throw new Error(`server_capabilities_configs row not found for server_id ${serverId}`);
          }
        }
      });

      return true;
    } catch (error) {
      log.error(`Error updating capabilities/member permissions configs for server_id: ${serverId}:`, error);
      return false;
    }
  }

  async updateNoticeEmbedsConfig(serverId: number, patch: Partial<ServerNoticeEmbedsConfigRow>): Promise<boolean> {
    return this.executeUpdate("server_notice_embeds_configs", serverId, patch);
  }

  async updateNsfwConfig(serverId: number, patch: Partial<ServerNsfwConfigRow>): Promise<boolean> {
    return this.executeUpdate("server_nsfw_configs", serverId, patch);
  }

  async updateSpeechConfig(serverId: number, patch: Partial<ServerSpeechConfigRow>): Promise<boolean> {
    return this.executeUpdate("server_speech_configs", serverId, patch);
  }

  async updateAutoTriggerConfig(serverId: number, patch: Partial<ServerAutoTriggerConfigRow>): Promise<boolean> {
    const { autoch_persona_overrides: overrides, ...tableColumns } = patch;
    const columnEntries = Object.entries(tableColumns).filter(([, v]) => v !== undefined);
    const hasColumns = columnEntries.length > 0;
    const hasOverrides = overrides !== undefined;

    if (!hasColumns && !hasOverrides) return false;

    try {
      await sql.begin(async (tx) => {
        await tx`
          INSERT INTO server_auto_trigger_configs (server_id) VALUES (${serverId})
          ON CONFLICT (server_id) DO NOTHING
        `;
        const existingConfigRows = await tx`
          SELECT server_id
          FROM server_auto_trigger_configs
          WHERE server_id = ${serverId}
          FOR UPDATE
        `;
        if (existingConfigRows.length === 0) {
          throw new Error(`server_auto_trigger_configs row not found for server_id ${serverId}`);
        }

        if (hasColumns) {
          const setParts: string[] = [];
          const values: SqlParameterArray = [];
          columnEntries.forEach(([key, value]) => {
            this.pushUpdateValue(key, value, setParts, values);
          });
          values.push(serverId);
          await tx.unsafe(
            `UPDATE server_auto_trigger_configs SET ${setParts.join(", ")} WHERE server_id = $${values.length}`,
            values as never[],
          );
        }

        if (hasOverrides) {
          await tx`DELETE FROM server_auto_trigger_persona_overrides WHERE server_id = ${serverId}`;
          for (const override of overrides) {
            await tx`
              INSERT INTO server_auto_trigger_persona_overrides (server_id, channel_disc_id, persona_id)
              VALUES (${serverId}, ${override.channel_disc_id}, ${override.persona_id})
            `;
          }
        }
      });
      return true;
    } catch (error) {
      log.error(`Error updating auto_trigger config for server_id: ${serverId}:`, error);
      return false;
    }
  }

  async updateChannelScopeConfig(serverId: number, patch: Partial<ServerChannelScopeConfigRow>): Promise<boolean> {
    return this.executeUpdate("server_channel_scope_configs", serverId, patch);
  }

  async updateTriggerBehaviorConfig(
    serverId: number,
    patch: Partial<ServerTriggerBehaviorConfigRow>,
  ): Promise<boolean> {
    return this.executeUpdate("server_trigger_behavior_configs", serverId, patch);
  }

  async loadImageStyleSnippets(serverId: number): Promise<ImageStyleSnippet[]> {
    const [row] = await sql`
      SELECT image_style_snippets FROM server_novelai_imagegen_configs WHERE server_id = ${serverId}
    `;
    return row ? imageStyleSnippetsSchema.parse(row.image_style_snippets) : [];
  }

  async replaceImageStyleSnippets(
    serverId: number,
    previous: readonly ImageStyleSnippet[],
    next: readonly ImageStyleSnippet[],
  ): Promise<"success" | "stale" | "write-failed"> {
    try {
      const [updated] = await sql`
        UPDATE server_novelai_imagegen_configs
        SET image_style_snippets = ${JSON.stringify(next)}::text::jsonb
        WHERE server_id = ${serverId} AND image_style_snippets = ${JSON.stringify(previous)}::text::jsonb
        RETURNING server_id
      `;
      return updated ? "success" : "stale";
    } catch (error) {
      log.error("Could not save image style snippets", error, { serverId });
      return "write-failed";
    }
  }

  async updateNovelaiImagegenConfig(
    serverId: number,
    patch: Partial<ServerNovelaiImagegenConfigRow>,
  ): Promise<boolean> {
    return this.executeUpdate("server_novelai_imagegen_configs", serverId, patch);
  }

  async updateByokConfig(serverId: number, patch: Partial<ServerByokConfigRow>): Promise<boolean> {
    return this.executeUpdate("server_byok_configs", serverId, patch);
  }

  async updateMemoryConfig(serverId: number, patch: Partial<ServerMemoryConfigRow>): Promise<boolean> {
    return this.executeUpdate("server_memory_configs", serverId, patch);
  }

  async updateStmConfig(serverId: number, patch: Partial<ServerStmConfigRow>): Promise<boolean> {
    return this.executeUpdate("server_stm_configs", serverId, patch);
  }

  async updateWelcomeConfig(
    serverId: number,
    patch: Partial<{
      welcome_channel_disc_id: string | null;
      welcome_prompt: string | null;
      welcome_persona_id: number | null;
    }>,
  ): Promise<boolean> {
    return this.executeUpdate("server_welcome_configs", serverId, patch);
  }

  // Wiping only config rows frees the /setup orphaned-alters constraint without touching personas rows, so alters
  // survive reset.
  async resetAllServerConfigs(serverId: number, txClient?: SQL): Promise<void> {
    if (txClient) {
      // Run queries sequentially on txClient because Bun SQL transactions share one connection and concurrent
      // Promise.all calls can interleave protocol frames.
      await txClient`DELETE FROM server_model_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_chat_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_member_permissions_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_capabilities_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_notice_embeds_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_nsfw_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_speech_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_auto_trigger_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_channel_scope_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_trigger_behavior_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_byok_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_novelai_imagegen_configs WHERE server_id = ${serverId}`;
      await txClient`DELETE FROM server_memory_configs WHERE server_id = ${serverId}`;
      return;
    }

    await Promise.all([
      sql`DELETE FROM server_model_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_chat_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_member_permissions_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_capabilities_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_notice_embeds_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_nsfw_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_speech_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_auto_trigger_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_channel_scope_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_trigger_behavior_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_byok_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_novelai_imagegen_configs WHERE server_id = ${serverId}`,
      sql`DELETE FROM server_memory_configs WHERE server_id = ${serverId}`,
    ]);
  }

  async getChatConfig(serverId: number): Promise<ServerChatConfigRow | null> {
    try {
      const [row] = await withTransientDbRetry(
        () => sql`SELECT * FROM server_chat_configs WHERE server_id = ${serverId}`,
        "load server chat config",
      );
      return (row as unknown as ServerChatConfigRow) ?? null;
    } catch (error) {
      log.error(`Error loading server_chat_configs for server ${serverId}:`, error);
      return null;
    }
  }

  async getModelConfig(serverId: number): Promise<ServerModelConfigRow | null> {
    try {
      const [row] = await withTransientDbRetry(
        () => sql`SELECT * FROM server_model_configs WHERE server_id = ${serverId}`,
        "load server model config",
      );
      return (row as unknown as ServerModelConfigRow) ?? null;
    } catch (error) {
      log.error(`Error loading server_model_configs for server ${serverId}:`, error);
      return null;
    }
  }

  async getSpeechConfig(serverId: number): Promise<ServerSpeechConfigRow | null> {
    try {
      const [row] = await withTransientDbRetry(
        () => sql`SELECT * FROM server_speech_configs WHERE server_id = ${serverId}`,
        "load server speech config",
      );
      return (row as unknown as ServerSpeechConfigRow) ?? null;
    } catch (error) {
      log.error(`Error loading server_speech_configs for server ${serverId}:`, error);
      return null;
    }
  }

  private async executeUpdate(
    tableName: string,
    serverId: number,
    patch: Record<string, unknown>,
    sqlClient: SQL = sql,
    credentialSelection?: { selections: SubscriptionCapability[]; subscription: boolean },
  ): Promise<boolean> {
    const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return false;

    try {
      const setParts: string[] = [];
      const values: SqlParameterArray = [];

      entries.forEach(([key, value]) => {
        this.pushUpdateValue(key, value, setParts, values);
      });

      if (credentialSelection?.selections.length && patch.subscription_capabilities === undefined) {
        const removed = `$${values.length + 1}::TEXT[]`;
        values.push(toPostgresTextArrayLiteral(credentialSelection.selections));
        const added = `$${values.length + 1}::TEXT[]`;
        values.push(toPostgresTextArrayLiteral(credentialSelection.subscription ? credentialSelection.selections : []));
        setParts.push(
          `subscription_capabilities = ARRAY(SELECT unnest(subscription_capabilities) EXCEPT SELECT unnest(${removed})) || ${added}`,
        );
      }
      const setClause = setParts.join(", ");
      values.push(serverId);
      const serverIdIndex = values.length;

      // sql.unsafe is required because tableName is dynamic across split-config tables and Bun's sql(patch) helper
      // cannot mix with a dynamic table identifier.
      const result = await sqlClient.unsafe(
        `UPDATE ${tableName} SET ${setClause} WHERE server_id = $${serverIdIndex} RETURNING server_id`,
        values,
      );
      return result.length > 0;
    } catch (error) {
      log.error(`Error updating ${tableName} for server_id: ${serverId}:`, error);
      return false;
    }
  }

  private pushUpdateValue(key: string, value: unknown, setParts: string[], values: SqlParameterArray): void {
    const placeholder = `$${values.length + 1}`;

    if (TEXT_ARRAY_CONFIG_COLUMNS.has(key)) {
      if (!Array.isArray(value)) {
        throw new Error(`Expected string array for ${key}`);
      }
      setParts.push(`${key} = ${placeholder}::TEXT[]`);
      values.push(toPostgresTextArrayLiteral(value));
      return;
    }

    if (JSONB_CONFIG_COLUMNS.has(key)) {
      setParts.push(`${key} = ${placeholder}::TEXT::JSONB`);
      values.push(value === null ? null : JSON.stringify(value));
      return;
    }

    if (Array.isArray(value)) {
      throw new Error(`Array-valued config column ${key} needs explicit SQL type handling`);
    }

    setParts.push(`${key} = ${placeholder}`);
    values.push(value as never);
  }

  async toExportShape(ownerId: string | number): Promise<ConfigExportShape | null> {
    const serverDiscId = String(ownerId);
    const serverId = await this.resolveServerId(serverDiscId);
    if (!serverId) return null;

    const [caps, nai, nsfw, speech, byok] = await Promise.all([
      this.sqlLoadCapabilitiesConfigs(serverId),
      this.sqlLoadNovelaiImagegenConfigs(serverId),
      this.sqlLoadNsfwConfigs(serverId),
      this.sqlLoadSpeechConfigs(serverId),
      this.sqlLoadByokConfigs(serverId),
    ]);

    if (!caps && !nai && !nsfw && !speech && !byok) return null;

    return { capabilities: caps, novelai_imagegen: nai, nsfw, speech, byok };
  }

  async fromExportShape(ownerId: string | number, data: ConfigExportShape): Promise<boolean> {
    const serverDiscId = String(ownerId);
    const serverId = await this.resolveServerId(serverDiscId);
    if (!serverId) {
      log.error(`ConfigRepository.fromExportShape: server ${serverDiscId} not found`);
      return false;
    }

    try {
      const ops: Promise<void>[] = [];

      if (data.capabilities) ops.push(this.sqlUpsertCapabilitiesConfigs(serverId, data.capabilities));
      if (data.novelai_imagegen) ops.push(this.sqlUpsertNovelaiImagegenConfigs(serverId, data.novelai_imagegen));
      if (data.nsfw) ops.push(this.sqlUpsertNsfwConfigs(serverId, data.nsfw));
      if (data.speech) ops.push(this.sqlUpsertSpeechConfigs(serverId, data.speech));
      if (data.byok) ops.push(this.sqlUpsertByokConfigs(serverId, data.byok));

      await Promise.all(ops);
      invalidateTomoriStateCache(serverDiscId);
      return true;
    } catch (error) {
      log.error(`ConfigRepository.fromExportShape: write failed for ${serverDiscId}:`, error);
      return false;
    }
  }

  private async resolveServerId(serverDiscId: string): Promise<number | null> {
    const [row] = await sql`
      SELECT server_id FROM servers WHERE server_disc_id = ${serverDiscId} LIMIT 1
    `;
    return (row?.server_id as number | undefined) ?? null;
  }

  private async sqlLoadCapabilitiesConfigs(serverId: number): Promise<ServerCapabilitiesConfigsRow | null> {
    try {
      const [row] = await sql`
        SELECT emoji_usage_enabled, sticker_usage_enabled, web_search_enabled,
               manage_message_enabled, thread_creation_enabled, imagegen_enabled,
               videogen_enabled, voice_message_enabled, user_blocking_enabled, time_awareness_enabled,
               tool_use_enabled, response_drafting_enabled, danbooru_enabled, conditioning_interactions_enabled, dice_rolling_enabled,
               task_management_enabled, cross_channel_messaging_enabled
        FROM server_capabilities_configs
        WHERE server_id = ${serverId}
      `;
      return row ? (row as unknown as ServerCapabilitiesConfigsRow) : null;
    } catch (error) {
      log.error(`Error loading server_capabilities_configs for server ${serverId}:`, error);
      return null;
    }
  }

  private async sqlLoadNovelaiImagegenConfigs(serverId: number): Promise<ServerNovelaiImagegenConfigsRow | null> {
    try {
      const [row] = await sql`
        SELECT nai_preset_name, image_style_snippets, image_default_positive_tags, image_default_negative_tags, nai_sampler,
               nai_steps, nai_scale, nai_noise_schedule, nai_cfg_rescale, nai_diffusion_model_id
        FROM server_novelai_imagegen_configs
        WHERE server_id = ${serverId}
      `;
      if (!row) return null;
      return {
        ...(row as unknown as ServerNovelaiImagegenConfigsRow),
        image_style_snippets: imageStyleSnippetsSchema.parse(row.image_style_snippets),
      };
    } catch (error) {
      log.error(`Error loading server_novelai_imagegen_configs for server ${serverId}:`, error);
      return null;
    }
  }

  private async sqlLoadNsfwConfigs(serverId: number): Promise<ServerNsfwConfigsRow | null> {
    try {
      const [row] = await sql`
        SELECT uncensor_injection_enabled, uncensor_unicode_space_enabled, uncensor_sanitize_enabled
        FROM server_nsfw_configs
        WHERE server_id = ${serverId}
      `;
      return row ? (row as unknown as ServerNsfwConfigsRow) : null;
    } catch (error) {
      log.error(`Error loading server_nsfw_configs for server ${serverId}:`, error);
      return null;
    }
  }

  private async sqlLoadSpeechConfigs(serverId: number): Promise<ServerSpeechConfigsRow | null> {
    try {
      const [row] = await sql`
        SELECT speech_design_endpoint_id, speech_clone_endpoint_id, speech_design_model_id, speech_clone_model_id, transcription_model_id,
               voice_llm_id, voice_stt_connection_id, voice_tts_connection_id, voice_reply_speaker_turns,
               voice_transcript_chat_mode, chatterbox_turbo_enabled,
               chatterbox_cfg_weight, chatterbox_exaggeration
        FROM server_speech_configs
        WHERE server_id = ${serverId}
      `;
      return row ? (row as unknown as ServerSpeechConfigsRow) : null;
    } catch (error) {
      log.error(`Error loading server_speech_configs for server ${serverId}:`, error);
      return null;
    }
  }

  private async sqlLoadByokConfigs(serverId: number): Promise<ServerByokConfigsRow | null> {
    try {
      const [row] = await sql`
        SELECT user_byok_mode
        FROM server_byok_configs
        WHERE server_id = ${serverId}
      `;
      return row ? (row as unknown as ServerByokConfigsRow) : null;
    } catch (error) {
      log.error(`Error loading server_byok_configs for server ${serverId}:`, error);
      return null;
    }
  }

  private async sqlUpsertCapabilitiesConfigs(serverId: number, row: ServerCapabilitiesConfigsRow): Promise<void> {
    await sql`
      INSERT INTO server_capabilities_configs (
        server_id, emoji_usage_enabled, sticker_usage_enabled, web_search_enabled,
        manage_message_enabled, thread_creation_enabled, imagegen_enabled,
        videogen_enabled, voice_message_enabled, user_blocking_enabled, time_awareness_enabled,
        tool_use_enabled, response_drafting_enabled, danbooru_enabled, conditioning_interactions_enabled, dice_rolling_enabled,
        task_management_enabled, cross_channel_messaging_enabled
      ) VALUES (
        ${serverId}, ${row.emoji_usage_enabled}, ${row.sticker_usage_enabled},
        ${row.web_search_enabled}, ${row.manage_message_enabled}, ${row.thread_creation_enabled},
        ${row.imagegen_enabled}, ${row.videogen_enabled}, ${row.voice_message_enabled},
        ${row.user_blocking_enabled}, ${row.time_awareness_enabled}, ${row.tool_use_enabled}, ${row.response_drafting_enabled},
        ${row.danbooru_enabled}, ${row.conditioning_interactions_enabled ?? true}, ${row.dice_rolling_enabled},
        ${row.task_management_enabled ?? true}, ${row.cross_channel_messaging_enabled ?? true}
      )
      ON CONFLICT (server_id) DO UPDATE SET
        emoji_usage_enabled    = EXCLUDED.emoji_usage_enabled,
        sticker_usage_enabled  = EXCLUDED.sticker_usage_enabled,
        web_search_enabled     = EXCLUDED.web_search_enabled,
        manage_message_enabled = EXCLUDED.manage_message_enabled,
        thread_creation_enabled = EXCLUDED.thread_creation_enabled,
        imagegen_enabled       = EXCLUDED.imagegen_enabled,
        videogen_enabled       = EXCLUDED.videogen_enabled,
        voice_message_enabled  = EXCLUDED.voice_message_enabled,
        user_blocking_enabled  = EXCLUDED.user_blocking_enabled,
        time_awareness_enabled = EXCLUDED.time_awareness_enabled,
        tool_use_enabled       = EXCLUDED.tool_use_enabled,
        response_drafting_enabled = EXCLUDED.response_drafting_enabled,
        danbooru_enabled       = EXCLUDED.danbooru_enabled,
        conditioning_interactions_enabled = EXCLUDED.conditioning_interactions_enabled,
        dice_rolling_enabled = EXCLUDED.dice_rolling_enabled,
        task_management_enabled = EXCLUDED.task_management_enabled,
        cross_channel_messaging_enabled = EXCLUDED.cross_channel_messaging_enabled,
        updated_at             = NOW()
    `;
  }

  private async sqlUpsertNovelaiImagegenConfigs(serverId: number, row: ServerNovelaiImagegenConfigsRow): Promise<void> {
    await sql`
      INSERT INTO server_novelai_imagegen_configs (
        server_id, nai_preset_name, image_style_snippets, image_default_positive_tags, image_default_negative_tags,
        nai_sampler, nai_steps, nai_scale, nai_noise_schedule, nai_cfg_rescale,
        nai_diffusion_model_id
      ) VALUES (
        ${serverId}, ${row.nai_preset_name}, ${JSON.stringify(row.image_style_snippets)}::text::jsonb,
        ${sql.array(row.image_default_positive_tags, "TEXT")},
        ${sql.array(row.image_default_negative_tags, "TEXT")}, ${row.nai_sampler}, ${row.nai_steps},
        ${row.nai_scale}, ${row.nai_noise_schedule}, ${row.nai_cfg_rescale},
        ${row.nai_diffusion_model_id}
      )
      ON CONFLICT (server_id) DO UPDATE SET
        nai_preset_name        = EXCLUDED.nai_preset_name,
        image_style_snippets   = EXCLUDED.image_style_snippets,
        image_default_positive_tags         = EXCLUDED.image_default_positive_tags,
        image_default_negative_tags      = EXCLUDED.image_default_negative_tags,
        nai_sampler            = EXCLUDED.nai_sampler,
        nai_steps              = EXCLUDED.nai_steps,
        nai_scale              = EXCLUDED.nai_scale,
        nai_noise_schedule     = EXCLUDED.nai_noise_schedule,
        nai_cfg_rescale        = EXCLUDED.nai_cfg_rescale,
        nai_diffusion_model_id = EXCLUDED.nai_diffusion_model_id,
        updated_at             = NOW()
    `;
  }

  private async sqlUpsertNsfwConfigs(serverId: number, row: ServerNsfwConfigsRow): Promise<void> {
    await sql`
      INSERT INTO server_nsfw_configs (
        server_id, uncensor_injection_enabled, uncensor_unicode_space_enabled, uncensor_sanitize_enabled
      ) VALUES (
        ${serverId}, ${row.uncensor_injection_enabled}, ${row.uncensor_unicode_space_enabled},
        ${row.uncensor_sanitize_enabled}
      )
      ON CONFLICT (server_id) DO UPDATE SET
        uncensor_injection_enabled     = EXCLUDED.uncensor_injection_enabled,
        uncensor_unicode_space_enabled = EXCLUDED.uncensor_unicode_space_enabled,
        uncensor_sanitize_enabled      = EXCLUDED.uncensor_sanitize_enabled,
        updated_at                     = NOW()
    `;
  }

  private async sqlUpsertSpeechConfigs(serverId: number, row: ServerSpeechConfigsRow): Promise<void> {
    await sql`
      INSERT INTO server_speech_configs (
        server_id, speech_design_endpoint_id, speech_clone_endpoint_id, speech_design_model_id, speech_clone_model_id, transcription_model_id, voice_transcript_chat_mode, chatterbox_turbo_enabled,
        chatterbox_cfg_weight, chatterbox_exaggeration,
        voice_llm_id, voice_stt_connection_id, voice_tts_connection_id, voice_reply_speaker_turns
      ) VALUES (
        ${serverId}, ${row.speech_design_endpoint_id}, ${row.speech_clone_endpoint_id}, ${row.speech_design_model_id}, ${row.speech_clone_model_id}, ${row.transcription_model_id ?? null}, ${row.voice_transcript_chat_mode}, ${row.chatterbox_turbo_enabled},
        ${row.chatterbox_cfg_weight}, ${row.chatterbox_exaggeration},
        ${row.voice_llm_id ?? null}, ${row.voice_stt_connection_id ?? null}, ${row.voice_tts_connection_id ?? null}, ${row.voice_reply_speaker_turns ?? 6}
      )
      ON CONFLICT (server_id) DO UPDATE SET
        speech_design_endpoint_id = EXCLUDED.speech_design_endpoint_id,
        speech_clone_endpoint_id = EXCLUDED.speech_clone_endpoint_id,
        speech_design_model_id = EXCLUDED.speech_design_model_id,
        speech_clone_model_id = EXCLUDED.speech_clone_model_id,
        transcription_model_id = EXCLUDED.transcription_model_id,
        voice_llm_id = EXCLUDED.voice_llm_id,
        voice_stt_connection_id = EXCLUDED.voice_stt_connection_id,
        voice_tts_connection_id = EXCLUDED.voice_tts_connection_id,
        voice_reply_speaker_turns = EXCLUDED.voice_reply_speaker_turns,
        voice_transcript_chat_mode = EXCLUDED.voice_transcript_chat_mode,
        chatterbox_turbo_enabled   = EXCLUDED.chatterbox_turbo_enabled,
        chatterbox_cfg_weight      = EXCLUDED.chatterbox_cfg_weight,
        chatterbox_exaggeration    = EXCLUDED.chatterbox_exaggeration,
        updated_at                 = NOW()
    `;
  }

  private async sqlUpsertByokConfigs(serverId: number, row: ServerByokConfigsRow): Promise<void> {
    await sql`
      INSERT INTO server_byok_configs (server_id, user_byok_mode)
      VALUES (${serverId}, ${row.user_byok_mode})
      ON CONFLICT (server_id) DO UPDATE SET
        user_byok_mode = EXCLUDED.user_byok_mode,
        updated_at     = NOW()
    `;
  }

  private rollAutochatTarget(minThreshold: number, maxThreshold: number): number {
    const normalizedMin = Math.max(minThreshold, 0);
    const normalizedMax = Math.max(maxThreshold, normalizedMin);

    if (normalizedMin <= 0 || normalizedMax <= 0) {
      return 0;
    }

    if (normalizedMin === normalizedMax) {
      return normalizedMin;
    }

    return Math.floor(Math.random() * (normalizedMax - normalizedMin + 1)) + normalizedMin;
  }

  private async setFallbackLlmRows(serverId: number, llmIds: number[]): Promise<boolean> {
    try {
      const ok = await this.updateModelConfig(serverId, { fallback_llm_ids: llmIds });
      if (!ok) {
        log.warn(
          `[FallbackConfig] setFallbackLlms matched 0 rows for server_id ${serverId} (requested ids: [${llmIds.join(", ")}])`,
        );
        return false;
      }
      if (this.fallbackDebugEnabled()) {
        log.info(`[FallbackDebug][setFallbackLlms] server_id=${serverId} requested_ids=[${llmIds.join(", ")}]`);
      }
      return true;
    } catch (error) {
      log.error(`Error setting fallback LLMs for server ${serverId} (ids: [${llmIds.join(", ")}]):`, error);
      return false;
    }
  }

  private async setFallbackModelRefRows(serverId: number, refs: FallbackModelRef[]): Promise<boolean> {
    try {
      const legacyIds = refs.filter((ref) => ref.type === "llm").map((ref) => ref.id);
      // Sync fallback_llm_ids so legacy readers keep working.
      const [refsOk, idsOk] = await Promise.all([
        this.updateChatConfig(serverId, { fallback_model_refs: refs }),
        this.updateModelConfig(serverId, { fallback_llm_ids: legacyIds }),
      ]);
      if (!refsOk || !idsOk) {
        log.warn(`[FallbackConfig] setFallbackModelRefs matched 0 rows for server_id ${serverId}`);
        return false;
      }
      return true;
    } catch (error) {
      log.error(`Error setting fallback model refs for server ${serverId}:`, error);
      return false;
    }
  }

  private fallbackDebugEnabled(): boolean {
    return new Set(["1", "true", "yes", "on"]).has((process.env.FALLBACK_DEBUG_ENABLED ?? "").trim().toLowerCase());
  }
}

export const configRepository = new ConfigRepository();
