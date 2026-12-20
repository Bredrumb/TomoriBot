export default {
  skills: {
    description: "Manage saved prompts for this server. Requires Manage Server.",
    manage: {
      description: "View, add, edit, or remove skills for this server.",
      title:
        "[Server skills](https://docs.tomoribot.app/en/features/chatting-personality/chatting-and-triggers/#server-skills)",
      select: "Choose a skill to preview its prompt, or add a new one.",
      full: "Choose a skill to preview its prompt. Remove a skill to make room for another.",
      empty: "Add a skill for members to run with `/skill`.",
      add: "+ Add Skill",
      manual: "Manual only. Run it with `/skill`.",
      unchanged: "This skill already has those settings.",
      stale: "The list changed or the form expired. Choose the skill again.",
      unavailable: "I couldn't load the skills for this server. Please try again.",
      retry: "Retry",
    },
    add: {
      title: "Add a Skill",
    },
    edit: {
      title: "Edit Skill",
    },
    remove: {
      title: "Remove Skill",
      confirm_title: "Remove `{name}`?",
      confirm_description:
        "Everyone on this server will lose access to this skill. You can restore it from a configuration export that includes it.",
      cancel: "Cancel",
      success_title: "Skill removed",
      success_description: "Removed `{name}`. To restore it, import a configuration export that includes it.",
    },
    name: "Skill Name",
    name_placeholder: "Translator",
    purpose: "When to Use",
    purpose_description: "Describe when I can choose this skill myself. Leave blank to use it only through /skill.",
    purpose_placeholder: "When someone asks for an English translation.",
    prompt: "Prompt to Execute",
    prompt_placeholder: "Translate {input} into English. Preserve the original tone.",
    hint: "Use `{input}` where you want the text from `/skill` to go. For example, `Translate {input} into English.` becomes `Translate bonjour into English.` when you enter `bonjour`.\n\nIf you skip the input, `{input}` becomes empty. If you leave out `{input}`, I add any input after the prompt.",
    server_only_title: "Server skills",
    server_only_description: "Use this command in a server.",
    empty_title: "No skills yet",
    empty_description: "Ask a server manager to add a skill for this server.",
    stale_title: "Skill list changed",
    stale_description: "Please run the command again and choose from the latest list.",
    invalid_title: "Check your skill",
    invalid_description:
      "Enter a name and prompt. Keep the name and usage hint on one line each. Names like `skill:123` are reserved.",
    limit_title: "Skill limit reached",
    limit_description: "This server can have up to {limit} skills. Remove one before adding another.",
    duplicate_title: "Name already in use",
    duplicate_description: "Choose a different name or edit the existing skill.",
    saved_title: "Skill saved",
    saved_description: "Members can now run `{name}` with `/skill`.",
    starters: {
      catch_up: {
        name: "Catch Me Up",
        prompt:
          "Catch someone up on the recent conversation in a few short bullets. Include the main topic, any decisions and what is still open. Stick to what you can see in this channel.",
      },
      explain: {
        name: "Explain Like I'm Five",
        prompt:
          "Explain the topic below, or the current conversation topic if blank. Use everyday words, one familiar analogy and a concrete example. Assume no prior knowledge.\n\n{input}",
      },
      advocate: {
        name: "Devil's Advocate",
        prompt:
          "Challenge the main argument being discussed. Identify its weakest assumption, give the strongest reasonable counterargument and suggest how to improve the original idea. Stay in character.",
      },
      fact_check: {
        name: "Fact Check",
        prompt:
          "Check the claim below, or the most recent factual claim in the conversation if blank. Search the web first if you can. Say whether it is accurate, misleading or false, explain why in a few sentences and say how confident you are. Stay in character.\n\n{input}",
      },
    },
  },
};
