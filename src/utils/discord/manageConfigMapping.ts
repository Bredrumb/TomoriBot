import type {
  AssembledServerConfig,
  ServerCapabilitiesConfigRow,
  ServerMemberPermissionsConfigRow,
} from "@/types/db/schema";

type BooleanColumn<T> = {
  [K in keyof T]-?: T[K] extends boolean ? K : never;
}[keyof T];

type ServerCapabilitiesBooleanColumn = BooleanColumn<ServerCapabilitiesConfigRow>;
type ServerMemberPermissionsBooleanColumn = BooleanColumn<ServerMemberPermissionsConfigRow>;

type CapabilitiesManageCapabilityColumn = Extract<
  ServerCapabilitiesBooleanColumn,
  | "emoji_usage_enabled"
  | "sticker_usage_enabled"
  | "web_search_enabled"
  | "manage_message_enabled"
  | "thread_creation_enabled"
  | "conditioning_interactions_enabled"
  | "dice_rolling_enabled"
  | "task_management_enabled"
  | "cross_channel_messaging_enabled"
  | "imagegen_enabled"
  | "danbooru_enabled"
  | "videogen_enabled"
  | "motion_viewer_enabled"
  | "voice_message_enabled"
  | "user_blocking_enabled"
  | "user_info_updates_enabled"
  | "time_awareness_enabled"
>;

type CapabilitiesManageMemberPermissionColumn = Extract<
  ServerMemberPermissionsBooleanColumn,
  "self_teaching_enabled" | "personal_memories_enabled"
>;

export type CapabilitiesManageConfigState = Pick<
  AssembledServerConfig,
  CapabilitiesManageCapabilityColumn | CapabilitiesManageMemberPermissionColumn
>;

interface PermissionDefinitionBase {
  page: "available-tools" | "context-additions";
  value: string;
  labelKey: string;
  descKey: string;
  getState: (config: CapabilitiesManageConfigState) => boolean;
  requiresElevenLabs?: boolean;
}

export type CapabilitiesManagePermissionDefinition =
  | (PermissionDefinitionBase & {
      table: "memberPermissions";
      dbColumn: CapabilitiesManageMemberPermissionColumn;
    })
  | (PermissionDefinitionBase & {
      table: "capabilities";
      dbColumn: CapabilitiesManageCapabilityColumn;
    });

type CapabilitiesManageConfigChange =
  | {
      value: string;
      table: "memberPermissions";
      dbColumn: CapabilitiesManageMemberPermissionColumn;
      isEnabled: boolean;
      labelKey: string;
    }
  | {
      value: string;
      table: "capabilities";
      dbColumn: CapabilitiesManageCapabilityColumn;
      isEnabled: boolean;
      labelKey: string;
    };

export interface CapabilitiesManageConfigWritePlan {
  method: "updateCapabilitiesAndMemberPermissionsConfig";
  patch: {
    capabilities: Partial<ServerCapabilitiesConfigRow>;
    memberPermissions: Partial<ServerMemberPermissionsConfigRow>;
  };
  changes: CapabilitiesManageConfigChange[];
}

const CAPABILITIES_MANAGE_PERMISSION_DEFINITIONS: readonly CapabilitiesManagePermissionDefinition[] = [
  {
    value: "selfteaching",
    page: "available-tools",
    table: "memberPermissions",
    dbColumn: "self_teaching_enabled",
    labelKey: "commands.capabilities.manage.selfteaching_option",
    descKey: "commands.capabilities.manage.selfteaching_desc",
    getState: (c) => c.self_teaching_enabled,
  },
  {
    value: "userinfo",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "user_info_updates_enabled",
    labelKey: "commands.capabilities.manage.userinfo_option",
    descKey: "commands.capabilities.manage.userinfo_desc",
    getState: (c) => c.user_info_updates_enabled ?? true,
  },
  {
    value: "stickerusage",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "sticker_usage_enabled",
    labelKey: "commands.capabilities.manage.stickerusage_option",
    descKey: "commands.capabilities.manage.stickerusage_desc",
    getState: (c) => c.sticker_usage_enabled,
  },
  {
    value: "websearch",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "web_search_enabled",
    labelKey: "commands.capabilities.manage.websearch_option",
    descKey: "commands.capabilities.manage.websearch_desc",
    getState: (c) => c.web_search_enabled,
  },
  {
    value: "managemessage",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "manage_message_enabled",
    labelKey: "commands.capabilities.manage.managemessage_option",
    descKey: "commands.capabilities.manage.managemessage_desc",
    getState: (c) => c.manage_message_enabled,
  },
  {
    value: "threadcreation",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "thread_creation_enabled",
    labelKey: "commands.capabilities.manage.threadcreation_option",
    descKey: "commands.capabilities.manage.threadcreation_desc",
    getState: (c) => c.thread_creation_enabled,
  },
  {
    value: "imagegen",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "imagegen_enabled",
    labelKey: "commands.capabilities.manage.imagegen_option",
    descKey: "commands.capabilities.manage.imagegen_desc",
    getState: (c) => c.imagegen_enabled,
  },
  {
    value: "danbooru",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "danbooru_enabled",
    labelKey: "commands.capabilities.manage.danbooru_option",
    descKey: "commands.capabilities.manage.danbooru_desc",
    getState: (c) => c.danbooru_enabled,
  },
  {
    value: "videogen",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "videogen_enabled",
    labelKey: "commands.capabilities.manage.videogen_option",
    descKey: "commands.capabilities.manage.videogen_desc",
    getState: (c) => c.videogen_enabled,
  },
  {
    value: "motionviewer",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "motion_viewer_enabled",
    labelKey: "commands.capabilities.manage.motionviewer_option",
    descKey: "commands.capabilities.manage.motionviewer_desc",
    getState: (c) => c.motion_viewer_enabled,
  },
  {
    value: "voicemessage",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "voice_message_enabled",
    labelKey: "commands.capabilities.manage.voicemessage_option",
    descKey: "commands.capabilities.manage.voicemessage_desc",
    getState: (c) => c.voice_message_enabled ?? true,
    requiresElevenLabs: true,
  },
  {
    value: "userblocking",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "user_blocking_enabled",
    labelKey: "commands.capabilities.manage.userblocking_option",
    descKey: "commands.capabilities.manage.userblocking_desc",
    getState: (c) => c.user_blocking_enabled ?? true,
  },
  {
    value: "dicerolling",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "dice_rolling_enabled",
    labelKey: "commands.capabilities.manage.dicerolling_option",
    descKey: "commands.capabilities.manage.dicerolling_desc",
    getState: (c) => c.dice_rolling_enabled ?? true,
  },
  {
    value: "taskmanagement",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "task_management_enabled",
    labelKey: "commands.capabilities.manage.taskmanagement_option",
    descKey: "commands.capabilities.manage.taskmanagement_desc",
    getState: (c) => c.task_management_enabled,
  },
  {
    value: "crosschannelmessaging",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "cross_channel_messaging_enabled",
    labelKey: "commands.capabilities.manage.crosschannelmessaging_option",
    descKey: "commands.capabilities.manage.crosschannelmessaging_desc",
    getState: (c) => c.cross_channel_messaging_enabled,
  },
  {
    value: "conditioninginteractions",
    page: "available-tools",
    table: "capabilities",
    dbColumn: "conditioning_interactions_enabled",
    labelKey: "commands.capabilities.manage.conditioninginteractions_option",
    descKey: "commands.capabilities.manage.conditioninginteractions_desc",
    getState: (c) => c.conditioning_interactions_enabled,
  },
  {
    value: "personalization",
    page: "context-additions",
    table: "memberPermissions",
    dbColumn: "personal_memories_enabled",
    labelKey: "commands.capabilities.manage.personalization_option",
    descKey: "commands.capabilities.manage.personalization_desc",
    getState: (c) => c.personal_memories_enabled,
  },
  {
    value: "emojiusage",
    page: "context-additions",
    table: "capabilities",
    dbColumn: "emoji_usage_enabled",
    labelKey: "commands.capabilities.manage.emojiusage_option",
    descKey: "commands.capabilities.manage.emojiusage_desc",
    getState: (c) => c.emoji_usage_enabled,
  },
  {
    value: "timeawareness",
    page: "context-additions",
    table: "capabilities",
    dbColumn: "time_awareness_enabled",
    labelKey: "commands.capabilities.manage.timeawareness_option",
    descKey: "commands.capabilities.manage.timeawareness_desc",
    getState: (c) => c.time_awareness_enabled ?? true,
  },
];

export function getCapabilitiesManagePermissionDefinitions(options?: {
  includeElevenLabs?: boolean;
  page?: "available-tools" | "context-additions";
}): readonly CapabilitiesManagePermissionDefinition[] {
  const definitions = options?.page
    ? CAPABILITIES_MANAGE_PERMISSION_DEFINITIONS.filter((def) => def.page === options.page)
    : CAPABILITIES_MANAGE_PERMISSION_DEFINITIONS;
  if (options?.includeElevenLabs === false) {
    return definitions.filter((def) => !def.requiresElevenLabs);
  }
  return definitions;
}

export function buildCapabilitiesManageConfigWritePlan(
  config: CapabilitiesManageConfigState,
  selectedValues: Iterable<string>,
  options?: { includeElevenLabs?: boolean; page?: "available-tools" | "context-additions" },
): CapabilitiesManageConfigWritePlan {
  const selectedValueSet = new Set(selectedValues);
  const definitions = getCapabilitiesManagePermissionDefinitions(options);
  const changes: CapabilitiesManageConfigChange[] = [];
  const capabilities: Partial<ServerCapabilitiesConfigRow> = {};
  const memberPermissions: Partial<ServerMemberPermissionsConfigRow> = {};

  for (const def of definitions) {
    const wasEnabled = def.getState(config);
    const isEnabled = selectedValueSet.has(def.value);
    if (wasEnabled === isEnabled) continue;

    const change = {
      value: def.value,
      table: def.table,
      dbColumn: def.dbColumn,
      isEnabled,
      labelKey: def.labelKey,
    } as CapabilitiesManageConfigChange;
    changes.push(change);

    if (change.table === "memberPermissions") {
      memberPermissions[change.dbColumn] = change.isEnabled;
    } else {
      capabilities[change.dbColumn] = change.isEnabled;
    }
  }

  return {
    method: "updateCapabilitiesAndMemberPermissionsConfig",
    patch: {
      capabilities,
      memberPermissions,
    },
    changes,
  };
}
