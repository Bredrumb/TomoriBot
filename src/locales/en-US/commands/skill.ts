export default {
  skill: {
    description: "Run a saved server skill on the recent conversation.",
    skill_description: "Choose a skill saved on this server or type its full name.",
    choice_separator: ": ",
    persona_description: "Choose a persona or leave this empty for automatic selection.",
    input_description: "Give the skill text or extra instructions for this reply.",
    input_required_title: "This Skill Needs Input",
    input_required_description: "Run `/skill` again and add text in the `input` field.",
    prompt_too_long_title: "Skill Prompt Too Long",
    prompt_too_long_description:
      "Try a shorter input. The saved prompt uses your input more than once, and the result exceeds 4,000 characters.",
    success_title: "Skill Started",
    success_description: "Running **{skill}** on the recent conversation.",
    no_messages_description: "Send a message in this channel before running `/skill`.",
    cooldown_active: "Please wait **{seconds}** seconds before using `/skill` again. Messages share this cooldown.",
    channel_not_whitelisted: "You can only run `/skill` in a channel your server allows for your roles.",
    persona_access_blocked:
      "Your whitelist and personal spotlight settings leave no personas available here for `/skill`.",
    persona_blocked_description:
      "{bot} has blocked you, so `/skill` can't make {bot} reply right now. The block lifts {time}.",
  },
};
