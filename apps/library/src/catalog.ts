import type { Persona } from "./model";

const temari: Persona = {
  id: "temari",
  name: "Temari",
  creator: "mirri",
  source: "TomoriBot",
  language: "English",
  rating: "SFW",
  tags: ["Playful", "Android", "Comedy"],
  downloads: 12451,
  summary:
    "An android who turns every conversation into a competition. Temari keeps a very careful tally of who won the last argument.",
  greetings: ["Ready for a rematch? I’ll even give you a head start this time."],
};

export const draft: Persona = {
  id: "rose",
  name: "Rose",
  creator: "mirri",
  source: "TomoriBot",
  language: "English",
  rating: "SFW",
  tags: ["Cheerful", "Android", "Adventure"],
  downloads: 0,
  summary:
    "A cheerful guide who collects maps of places she’s never been. She’s looking for a companion for her first expedition.",
  greetings: ["I found a staircase that isn’t on any of my maps! Want to see where it goes?"],
};

const [local] = Object.values(
  import.meta.glob<{ catalog: Persona[]; newest: string[] }>("../.local/catalog.ts", { eager: true }),
);

export const catalog = [temari, ...(local?.catalog ?? [])];
export const newest = [draft.id, ...(local?.newest ?? [temari.id])];
