import { createHash } from "node:crypto";
import {
  ButtonStyle,
  ComponentType,
  type ActionRowData,
  type ButtonComponentData,
  type ComponentInContainerData,
  type StringSelectMenuComponentData,
  type SelectMenuComponentOptionData,
  type TextDisplayComponentData,
} from "discord.js";
import type { PanelReadStatus } from "@/types/discord/panel";
import type { VoiceSampleRow } from "@/types/db/schema";
import {
  CONFIG_ROUTE_NAMESPACE,
  CONFIG_ROUTE_VERSION,
  buildConfigRouteId,
  buildConfigRouteSegments,
} from "@/utils/discord/configPanelCatalog";
import { buildPaginationRow } from "@/utils/discord/ui/panel";
import { safeSelectOptionText } from "@/utils/discord/ui/modals";
import { DISCORD_SELECT_OPTIONS_MAX } from "@/utils/discord/ui/componentsV2Limits";
import { statusNote } from "@/utils/discord/ui/statusTitle";
import { localizer } from "@/utils/text/localizer";
import {
  buildTextPreview,
  textPreviewFooterKey,
  textPreviewFooterVars,
  CV2_TEXT_PREVIEW_BUDGET,
} from "@/utils/text/textPreview";

export const CONFIG_VOICE_IMPORT_PAGE_SIZE = DISCORD_SELECT_OPTIONS_MAX;
export const CONFIG_VOICE_SAMPLE_PAGE_SIZE = DISCORD_SELECT_OPTIONS_MAX - 1;
export const CONFIG_VOICE_SAMPLE_ADD_VALUE = "action:add-sample";
export const CONFIG_VOICE_REPLY_SPEAKER_TURNS = [3, 6, 12, 24] as const;
export const CONFIG_VOICE_REPLY_SPEAKER_TURNS_DEFAULT = 6;

export interface ConfigVoiceSamplePreview {
  sampleId: number;
  fingerprint: string;
  attachmentName: string;
  buffer?: Buffer;
  unavailable: boolean;
}

export interface ConfigVoicesView {
  replySpeakerTurns?: number;
  turboEnabled: boolean;
  cfgWeight: number;
  exaggeration: number;
  // Caller passes an already-sliced page rather than the full library, so totalSampleCount and start drive paging.
  samples: readonly VoiceSampleRow[];
  totalSampleCount: number;
  start: number;
  selectedIndex: number | null;
  preview?: ConfigVoiceSamplePreview;
  canImportElevenLabs?: boolean;
  importChooser?: {
    choices: { name: string; fingerprint: string }[];
    start: number;
    total: number;
  };
  removeConfirm?: { index: number; fp: string; refCount: number; nonce?: string };
}

export function voiceSampleAttachmentName(sampleId: number): string {
  return `voice_sample_${sampleId}.wav`;
}

export function computeVoiceSampleFingerprint(sample: VoiceSampleRow): string {
  return createHash("sha256")
    .update(`vsample:${sample.sample_id ?? ""}:${sample.name}:${sample.file_path}:${sample.ref_text ?? ""}`)
    .digest("base64url")
    .slice(0, 8);
}

export function encodeVoiceSampleOptionValue(index: number, fp: string): string {
  return `${index}:${fp}`;
}

export function decodeVoiceSampleOptionValue(value: string): { index: number; fp: string } | null {
  const separator = value.indexOf(":");
  if (separator < 0) return null;
  const rawIndex = value.slice(0, separator);
  const fp = value.slice(separator + 1);
  const index = Number.parseInt(rawIndex, 10);
  if (!Number.isInteger(index) || index < 0 || !/^[A-Za-z0-9_-]{8}$/.test(fp)) {
    return null;
  }
  return { index, fp };
}

export function resolveSelectedVoiceSample(
  view: ConfigVoicesView,
): { sample: VoiceSampleRow; preview?: ConfigVoiceSamplePreview } | null {
  if (view.selectedIndex === null || !Number.isSafeInteger(view.selectedIndex)) return null;
  const offset = view.selectedIndex - view.start;
  if (offset < 0 || offset >= view.samples.length) return null;

  const sample = view.samples[offset];
  if (!sample || typeof sample.sample_id !== "number") return null;

  const preview = view.preview;
  if (
    !preview ||
    preview.sampleId !== sample.sample_id ||
    preview.fingerprint !== computeVoiceSampleFingerprint(sample) ||
    preview.attachmentName !== voiceSampleAttachmentName(sample.sample_id)
  ) {
    return { sample };
  }

  return { sample, preview };
}

function heading(locale: string, titleKey: string, descriptionKey: string): ComponentInContainerData {
  return {
    type: ComponentType.TextDisplay,
    content: `### ${localizer(locale, titleKey)}\n${localizer(locale, descriptionKey)}`,
  };
}

export function buildConfigVoicesBody(input: {
  locale: string;
  readStatus: PanelReadStatus;
  view?: ConfigVoicesView;
}): ComponentInContainerData[] {
  const { locale, readStatus } = input;
  const writesDisabled = readStatus !== "fresh";
  const view: ConfigVoicesView = input.view ?? {
    turboEnabled: false,
    cfgWeight: 0.5,
    exaggeration: 0.5,
    samples: [],
    totalSampleCount: 0,
    start: 0,
    selectedIndex: null,
  };

  const components: ComponentInContainerData[] = [];

  components.push(
    heading(locale, "commands.config.panel.voices.page.title", "commands.config.panel.voices.page.description"),
  );

  const turboStatus = view.turboEnabled
    ? localizer(locale, "commands.config.panel.voices.page.status_enabled")
    : localizer(locale, "commands.config.panel.voices.page.status_disabled");

  components.push({
    type: ComponentType.TextDisplay,
    content: `**${localizer(locale, "commands.config.panel.voices.page.parameters_title")}**
> ${localizer(locale, "commands.config.panel.voices.page.parameters_turbo_label")}: ${turboStatus}
> ${localizer(locale, "commands.config.panel.voices.page.parameters_cfg_label")}: ${view.cfgWeight}
> ${localizer(locale, "commands.config.panel.voices.page.parameters_exaggeration_label")}: ${view.exaggeration}

${
  view.turboEnabled
    ? statusNote("warning", localizer(locale, "commands.config.panel.voices.parameters.turbo_notice"))
    : localizer(locale, "commands.config.panel.voices.parameters.standard_notice")
}`,
  });

  components.push({
    type: ComponentType.ActionRow,
    components: [
      {
        type: ComponentType.Button,
        style: ButtonStyle.Secondary,
        customId: buildConfigRouteId({ action: "tts-parameters-open", locale }),
        label: localizer(locale, "commands.config.panel.voices.page.parameters_button"),
        disabled: writesDisabled,
      },
    ],
  } satisfies ActionRowData<ButtonComponentData>);

  // Confirmation stays attachment-free so a removal action cannot retain an earlier preview.
  if (view.removeConfirm) {
    const confirm = view.removeConfirm;
    const targetSample = view.samples.find((_, i) => view.start + i === confirm.index);
    const targetName = targetSample ? targetSample.name : "";

    components.push(
      {
        type: ComponentType.TextDisplay,
        content: `### ${localizer(locale, "commands.config.panel.voices.page.confirm_title")}\n${localizer(locale, "commands.config.panel.voices.page.confirm_description", { name: targetName, refs: confirm.refCount })}`,
      },
      {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.Button,
            style: ButtonStyle.Danger,
            customId: buildConfigRouteId({
              action: "voice-sample-remove-confirm",
              locale,
              index: confirm.index,
              fp: confirm.fp,
              nonce: confirm.nonce ?? "00000000",
            }),
            label: localizer(locale, "commands.config.panel.voices.page.confirm_remove_button"),
            disabled: writesDisabled,
          },
          {
            type: ComponentType.Button,
            style: ButtonStyle.Secondary,
            customId: buildConfigRouteId({ action: "voice-sample-remove-cancel", locale }),
            label: localizer(locale, "commands.config.panel.voices.page.cancel_remove_button"),
          },
        ],
      } satisfies ActionRowData<ButtonComponentData>,
    );

    return components;
  }

  if (view.canImportElevenLabs && view.importChooser) {
    const { choices, start, total } = view.importChooser;
    components.push(
      {
        type: ComponentType.TextDisplay,
        content: `**${localizer(locale, "commands.config.panel.voices.page.import_button")}**`,
      },
      {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.StringSelect,
            customId: buildConfigRouteId({ action: "voice-sample-import-select", locale, start }),
            placeholder: localizer(locale, "commands.config.panel.voices.page.import_select"),
            disabled: writesDisabled,
            options: choices.map((choice, index) => ({
              label: safeSelectOptionText(
                choice.name || localizer(locale, "commands.config.panel.voice_page_named_voice"),
                100,
              ),
              value: encodeVoiceSampleOptionValue(start + index, choice.fingerprint),
            })),
          },
        ],
      },
    );
    const pagination = buildPaginationRow({
      locale,
      rangeIndex: start / CONFIG_VOICE_IMPORT_PAGE_SIZE,
      rangeCount: Math.ceil(total / CONFIG_VOICE_IMPORT_PAGE_SIZE),
      namespace: CONFIG_ROUTE_NAMESPACE,
      version: CONFIG_ROUTE_VERSION,
      buildSegments: {
        page: (page) =>
          buildConfigRouteSegments({
            action: "voice-sample-import-page",
            locale,
            start: page * CONFIG_VOICE_IMPORT_PAGE_SIZE,
          }),
      },
      disabled: writesDisabled,
    });
    if (pagination) components.push(pagination);
    components.push({
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.Button,
          style: ButtonStyle.Secondary,
          customId: buildConfigRouteId({ action: "voice-sample-page", locale, start: 0 }),
          label: localizer(locale, "commands.config.panel.voices.page.cancel_remove_button"),
        },
      ],
    });
    return components;
  }

  const selected = resolveSelectedVoiceSample(view);
  let libraryBody: string;
  if (view.samples.length === 0) {
    libraryBody = localizer(locale, "commands.config.panel.voices.page.empty_library");
  } else if (!selected) {
    libraryBody = localizer(locale, "commands.config.panel.voices.page.select_sample_prompt");
  } else {
    const lines = [`> ${(selected.sample.duration_ms / 1000).toFixed(1)}s duration`];
    if (selected.sample.ref_text?.trim()) {
      lines.push(`> *${buildTextPreview(selected.sample.ref_text, 100).text}*`);
    }
    if (selected.preview?.unavailable) {
      lines.push(`-# ${localizer(locale, "commands.config.panel.voices.page.audio_preview_unavailable")}`);
    }
    libraryBody = lines.join("\n");
  }

  const libraryPreview = buildTextPreview(libraryBody, CV2_TEXT_PREVIEW_BUDGET);
  const libraryFooterKey = textPreviewFooterKey(libraryPreview);
  const finalLibraryText = libraryFooterKey
    ? `${libraryPreview.text}\n-# ${localizer(locale, libraryFooterKey, textPreviewFooterVars(libraryPreview, locale))}`
    : libraryPreview.text;

  const libraryHeader: TextDisplayComponentData = {
    type: ComponentType.TextDisplay,
    content: `**${localizer(locale, "commands.config.panel.voices.page.library_header")}**`,
  };
  const libraryText: TextDisplayComponentData = {
    type: ComponentType.TextDisplay,
    content: finalLibraryText,
  };

  components.push(libraryHeader);

  const selectOptions: SelectMenuComponentOptionData[] = [
    { label: localizer(locale, "commands.config.panel.voices.page.add_button"), value: CONFIG_VOICE_SAMPLE_ADD_VALUE },
    ...view.samples.map((sample, offset) => {
      const absoluteIndex = view.start + offset;
      const fp = computeVoiceSampleFingerprint(sample);
      return {
        label: safeSelectOptionText(sample.name, 100),
        value: encodeVoiceSampleOptionValue(absoluteIndex, fp),
        description: sample.ref_text
          ? safeSelectOptionText(sample.ref_text.trim(), 100)
          : sample.duration_ms > 0
            ? `${(sample.duration_ms / 1000).toFixed(1)}s`
            : undefined,
        default: view.selectedIndex !== null && view.selectedIndex === absoluteIndex,
      };
    }),
  ];

  components.push({
    type: ComponentType.ActionRow,
    components: [
      {
        type: ComponentType.StringSelect,
        customId: buildConfigRouteId({
          action: "voice-sample-select",
          locale,
          start: view.start,
        }),
        placeholder: safeSelectOptionText(
          localizer(locale, "commands.config.panel.voices.page.sample_select_placeholder"),
          150,
        ),
        options: selectOptions,
        disabled: writesDisabled,
      },
    ],
  } satisfies ActionRowData<StringSelectMenuComponentData>);

  components.push(libraryText);

  if (selected?.preview?.buffer && !selected.preview.unavailable) {
    components.push({
      type: ComponentType.File,
      file: { url: `attachment://${selected.preview.attachmentName}` },
    });
  }

  const rangeCount = Math.max(1, Math.ceil(view.totalSampleCount / CONFIG_VOICE_SAMPLE_PAGE_SIZE));
  const rangeIndex = Math.min(Math.max(0, Math.floor(view.start / CONFIG_VOICE_SAMPLE_PAGE_SIZE)), rangeCount - 1);

  const paginationRow = buildPaginationRow({
    locale,
    rangeIndex,
    rangeCount,
    namespace: CONFIG_ROUTE_NAMESPACE,
    version: CONFIG_ROUTE_VERSION,
    buildSegments: {
      page: (targetRangeIndex) =>
        buildConfigRouteSegments({
          action: "voice-sample-page",
          locale,
          start: targetRangeIndex * CONFIG_VOICE_SAMPLE_PAGE_SIZE,
        }),
    },
    disabled: writesDisabled,
  });

  if (paginationRow) {
    components.push(paginationRow);
  }

  const isSelected =
    view.selectedIndex !== null &&
    view.selectedIndex !== undefined &&
    view.samples.some((_, i) => view.start + i === view.selectedIndex);

  const selectedSample = isSelected ? view.samples.find((_, i) => view.start + i === view.selectedIndex) : undefined;

  const removeFp = selectedSample ? computeVoiceSampleFingerprint(selectedSample) : "00000000";
  const removeIndex = isSelected ? (view.selectedIndex as number) : 0;

  const sampleActions: ButtonComponentData[] = [
    {
      type: ComponentType.Button,
      style: ButtonStyle.Danger,
      customId: buildConfigRouteId({
        action: "voice-sample-remove-view",
        locale,
        index: removeIndex,
        fp: removeFp,
      }),
      label: localizer(locale, "commands.config.panel.voices.page.remove_button"),
      disabled: writesDisabled || !isSelected,
    },
  ];
  if (view.canImportElevenLabs) {
    sampleActions.push({
      type: ComponentType.Button,
      style: ButtonStyle.Secondary,
      customId: buildConfigRouteId({ action: "voice-sample-import-page", locale, start: 0 }),
      label: localizer(locale, "commands.config.panel.voices.page.import_button"),
      disabled: writesDisabled,
    });
  }
  components.push({ type: ComponentType.ActionRow, components: sampleActions });

  components.push(
    {
      type: ComponentType.TextDisplay,
      content: localizer(locale, "commands.config.panel.voices.page.reply_speaker_turns_description"),
    },
    {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.StringSelect,
          customId: buildConfigRouteId({ action: "voice-reply-speaker-turns-select", locale }),
          placeholder: localizer(locale, "commands.config.panel.voices.page.reply_speaker_turns_placeholder"),
          options: CONFIG_VOICE_REPLY_SPEAKER_TURNS.map((turns) => ({
            label: localizer(locale, "commands.config.panel.voices.page.reply_speaker_turns_option", { turns }),
            value: String(turns),
            default: turns === (view.replySpeakerTurns ?? CONFIG_VOICE_REPLY_SPEAKER_TURNS_DEFAULT),
          })),
          disabled: writesDisabled,
        },
      ],
    } satisfies ActionRowData<StringSelectMenuComponentData>,
  );

  return components;
}
