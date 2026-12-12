import { MessageFlags, type Attachment, type ChatInputCommandInteraction } from "discord.js";
import { parseExportFile } from "@/types/db/dataExport";
import type { StandardEmbedOptions } from "@/types/discord/embed";
import { createNonce } from "@/utils/discord/panelRouteTokens";
import { deliverGuardedPanel } from "@/utils/discord/interactions/panelController";
import {
  isWorkspaceTransferAuthorized,
  resolveWorkspaceTransferKey,
} from "@/utils/discord/interactions/transferAuthorization";
import {
  storeTransferSnapshot,
  type TransferSnapshotRecordInput,
} from "@/utils/discord/interactions/transferSnapshotStore";
import type { ComponentsV2MessagePayload } from "@/utils/discord/ui/componentsV2Limits";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import {
  buildConfigTransferPreviewPayload,
  getPresentedConfigSections,
  type ConfigTransferKind,
} from "@/utils/discord/ui/transferPanel";
import { ColorCode, log } from "@/utils/misc/logger";
import { IMPORT_LIMITS } from "@/utils/security/rateLimiter";
import { safeDownload, type SafeDownloadResult } from "@/utils/security/safeDownload";
import { readImportFile } from "@/utils/discord/importFileIntake";

export type ConfigImportScope = "workspace" | "personal";

// Excludes config import helper from commandLoader discovery (scanned as command otherwise).
export const isCommandEnabled = () => false;

// Combined v1 server/personal exports are excluded because they bundle memories with config, so this entry point
// refuses partial applies.
const CONFIG_IMPORT_SOURCE_TYPES: Record<ConfigTransferKind, readonly string[]> = {
  workspace_config: ["workspace_config", "server_config"],
  personal_config: ["personal_config", "personal_settings"],
};

export function isConfigImportSourceTypeForKind(kind: ConfigTransferKind, sourceType: string): boolean {
  return CONFIG_IMPORT_SOURCE_TYPES[kind].includes(sourceType);
}

export interface ConfigImportDependencies {
  downloadAttachment(attachment: Attachment): Promise<SafeDownloadResult>;
  createSnapshotNonce(): string;
  storeSnapshot(nonce: string, record: TransferSnapshotRecordInput): void;
  deliverPreview(
    interaction: ChatInputCommandInteraction,
    locale: string,
    payload: ComponentsV2MessagePayload,
  ): Promise<unknown>;
  replyInfoEmbed(
    interaction: ChatInputCommandInteraction,
    locale: string,
    options: StandardEmbedOptions,
    flags?: MessageFlags,
  ): Promise<void>;
}

const defaultDependencies: ConfigImportDependencies = {
  downloadAttachment: (attachment) =>
    safeDownload(attachment.url, {
      maxSizeMB: IMPORT_LIMITS.MAX_DATA_IMPORT_SIZE_MB,
      timeoutMs: 10_000,
      knownSize: attachment.size,
    }),
  createSnapshotNonce: createNonce,
  storeSnapshot: storeTransferSnapshot,
  deliverPreview: (interaction, locale, payload) => deliverGuardedPanel(interaction, payload, { locale }),
  replyInfoEmbed,
};

// Validated snapshots stay behind an actor-bound nonce for config-continue and config-apply, so no DB write happens
// before config-apply runs.
export async function startConfigImport(
  interaction: ChatInputCommandInteraction,
  locale: string,
  kind: ConfigTransferKind,
  overrides: Partial<ConfigImportDependencies> = {},
): Promise<void> {
  const dependencies: ConfigImportDependencies = { ...defaultDependencies, ...overrides };
  const scope: ConfigImportScope = kind === "workspace_config" ? "workspace" : "personal";
  const destinationKey = scope === "workspace" ? resolveWorkspaceTransferKey(interaction) : interaction.user.id;
  const refuseInvalidFile = () =>
    dependencies.replyInfoEmbed(interaction, locale, {
      titleKey: "commands.data.import.invalid_file_title",
      descriptionKey: "commands.data.import.invalid_file_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });

  try {
    if (scope === "workspace" && !isWorkspaceTransferAuthorized(interaction)) {
      await dependencies.replyInfoEmbed(interaction, locale, {
        titleKey: "commands.data.import.no_permission_title",
        descriptionKey: "commands.data.import.no_permission_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const attachment = interaction.options.getAttachment("file", true);
    const intake = await readImportFile(interaction, attachment, dependencies);
    if (!intake.ok) {
      await refuseInvalidFile();
      return;
    }

    const parseResult = parseExportFile(intake.jsonData);
    if (!parseResult.success) {
      await refuseInvalidFile();
      return;
    }

    if (!isConfigImportSourceTypeForKind(kind, parseResult.sourceType)) {
      await dependencies.replyInfoEmbed(interaction, locale, {
        titleKey: "commands.transfer.config_wrong_file_title",
        descriptionKey: "commands.transfer.config_wrong_file_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!interaction.guildId && parseResult.detectedSections.includes("skills")) {
      parseResult.detectedSections = parseResult.detectedSections.filter((section) => section !== "skills");
      parseResult.droppedFields.push("skills");
    }
    const presentedSections = getPresentedConfigSections(kind, parseResult.detectedSections);
    if (presentedSections.length === 0) {
      await dependencies.replyInfoEmbed(interaction, locale, {
        titleKey: "commands.transfer.config_no_importable_sections_title",
        descriptionKey: "commands.transfer.config_no_importable_sections_description",
        color: ColorCode.WARN,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const nonce = dependencies.createSnapshotNonce();
    dependencies.storeSnapshot(nonce, {
      actorDiscId: interaction.user.id,
      kind,
      ownership: scope,
      destinationKey,
      fingerprint: intake.fingerprint,
      exportResult: parseResult,
    });

    await dependencies.deliverPreview(
      interaction,
      locale,
      buildConfigTransferPreviewPayload({
        locale,
        kind,
        detectedSections: parseResult.detectedSections,
        droppedFields: parseResult.droppedFields,
        nonce,
      }),
    );
  } catch (error) {
    log.error(`Error starting the ${kind} import:`, error, {
      errorType: "CommandExecutionError",
      metadata: { commandName: `import ${kind}` },
    });

    await dependencies.replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
  }
}
