export function configToFeatureFlags(config: {
  sticker_usage_enabled: boolean;
  web_search_enabled: boolean;
  self_teaching_enabled: boolean;
  manage_message_enabled: boolean;
  imagegen_enabled: boolean;
  videogen_enabled: boolean;
  voice_message_enabled: boolean;
  user_blocking_enabled: boolean;
  user_info_updates_enabled: boolean;
  thread_creation_enabled: boolean;
  conditioning_interactions_enabled: boolean;
  dice_rolling_enabled: boolean;
  task_management_enabled: boolean;
  cross_channel_messaging_enabled: boolean;
  danbooru_enabled: boolean;
  motion_viewer_enabled: boolean;
}): Record<string, boolean> {
  return {
    sticker_usage: config.sticker_usage_enabled,
    web_search: config.web_search_enabled,
    self_teaching: config.self_teaching_enabled,
    manage_message: config.manage_message_enabled,
    image_gen: config.imagegen_enabled,
    video_gen: config.videogen_enabled,
    voice_message: config.voice_message_enabled,
    user_blocking: config.user_blocking_enabled,
    user_info_updates: config.user_info_updates_enabled,
    thread_creation: config.thread_creation_enabled,
    conditioning_interactions: config.conditioning_interactions_enabled,
    dice_rolling: config.dice_rolling_enabled,
    task_management: config.task_management_enabled,
    cross_channel_messaging: config.cross_channel_messaging_enabled,
    danbooru: config.danbooru_enabled,
    motion_viewer: config.motion_viewer_enabled,
  };
}
