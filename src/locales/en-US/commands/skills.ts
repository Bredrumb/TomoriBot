export default {
  skills: {
    description: "Manage saved prompts for this server. Requires Manage Server.",
    add: {
      description: "Save a new skill for this server.",
      title: "Add a Skill",
    },
    edit: {
      description: "Change a skill's name, prompt, or when I can use it.",
      skill_description: "Choose the skill to edit.",
      title: "Edit a Skill",
    },
    remove: {
      description: "Choose server skills to delete.",
      title: "Remove Skills",
      label: "Skills to keep",
      instructions: "Uncheck skills to remove them. You can review your choices before deleting.",
      confirm_title: "Delete these skills?",
      confirm_description:
        "Everyone on this server will lose access to these skills. You can restore them from a saved configuration export.\n\n{names}",
      confirm: "Delete skills",
      cancel: "Cancel",
      unchanged_title: "No changes",
      unchanged_description: "You kept all the skills.",
      success_title: "Skills removed",
      success_description:
        "Removed the following skills from this server. To restore them, import a configuration export that includes them.\n\n{names}",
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
    limit_description:
      "This server has room for {limit} skills. Remove one with `/skills remove` before adding another.",
    duplicate_title: "Name already in use",
    duplicate_description: "Choose a different name or update this skill with `/skills edit`.",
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
      settle: {
        name: "Settle This",
        prompt:
          "Give each side of the current disagreement a fair hearing. Deliver your own verdict in character and explain what tipped the balance. Say what information is missing if you cannot decide.",
      },
      hot_take: {
        name: "Hot Take",
        prompt:
          "Give a surprising opinion that fits your personality. Defend it briefly. Use the topic below or, if blank, the current conversation.\n\n{input}",
      },
      previously: {
        name: "Previously On...",
        prompt:
          "Recap recent events like the opening narration of a TV episode. End on a cliffhanger grounded in what actually happened.",
      },
      twist: {
        name: "Plot Twist",
        prompt:
          "Introduce one unexpected but plausible development into the current roleplay scene. Preserve continuity and leave the participants free to decide how they react.",
      },
      quest: {
        name: "Side Quest",
        prompt:
          "Invent a short, amusing challenge inspired by this conversation. Give it a quest title, an objective the group can try together and a fictional reward.",
      },
    },
  },
};
