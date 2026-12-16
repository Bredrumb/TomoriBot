import type { Persona } from "./model";

export function downloadCard(persona: Persona, format: "tomoribot" | "sillytavern"): void {
  const { name, summary, greetings, tags, creator, rating } = persona;
  const card =
    format === "tomoribot"
      ? {
          version: "1.0.0",
          type: "preset",
          exported_at: new Date().toISOString(),
          data: {
            tomori_nickname: name,
            attribute_list: [summary],
            sample_dialogues_in: greetings.map(() => "__UNPAIRED_SAMPLE_DIALOGUE__"),
            sample_dialogues_out: greetings,
            trigger_words: [name],
            is_nsfw: rating !== "SFW",
          },
        }
      : {
          spec: "chara_card_v2",
          spec_version: "2.0",
          data: {
            name,
            description: summary,
            personality: "",
            scenario: "",
            first_mes: greetings[0] ?? "",
            mes_example: "",
            creator_notes: "",
            system_prompt: "",
            post_history_instructions: "",
            alternate_greetings: greetings.slice(1),
            tags: rating === "SFW" ? tags : [...new Set([rating, ...tags])],
            creator,
            character_version: "",
            extensions: {},
          },
        };

  const file = new Blob([JSON.stringify(card, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = `${name}-${format}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
