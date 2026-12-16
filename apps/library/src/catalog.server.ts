import "@tanstack/react-start/server-only";
import { readFile } from "node:fs/promises";
import { canView, type Session } from "./access";
import { demoCreator, type Persona } from "./model";

const temari: Persona = {
  id: "temari",
  name: "Temari",
  creator: demoCreator,
  source: "TomoriBot",
  language: "English",
  rating: "SFW",
  tags: ["Playful", "Android", "Comedy"],
  downloads: 12451,
  summary:
    "An android who turns every conversation into a competition. Temari keeps a very careful tally of who won the last argument.",
  greetings: ["Ready for a rematch? I’ll even give you a head start this time."],
};

const draft: Persona = {
  unpublished: true,
  id: "rose",
  name: "Rose",
  creator: demoCreator,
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

const catalog = [temari, ...(local?.catalog ?? []), draft];
const newest = [draft.id, ...(local?.newest ?? [temari.id])];

export function visibleCatalog(session: Session) {
  const personas = catalog.filter((person) => canView(person, session));
  const ids = new Set(personas.map((person) => person.id));
  return { personas, newest: newest.filter((id) => ids.has(id)) };
}

const images = new Map<string, { owner: Persona; path: string }>();
for (const person of catalog) {
  for (const id of [person.id, ...(person.artwork ?? [])]) {
    const file = `${id}.webp`;
    if (!/^[\w-]+$/.test(id) || images.has(file)) throw new Error("Invalid or duplicate artwork ID");
    images.set(file, { owner: person, path: `artwork/${file}` });
  }
}

export async function artwork(file: string, session: Session) {
  const image = images.get(file);
  if (!image || !canView(image.owner, session)) return new Response(null, { status: 404 });
  try {
    const bytes = await readFile(image.path);
    return new Response(bytes, { headers: { "Content-Type": "image/webp" } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Response(null, { status: 404 });
    throw error;
  }
}
