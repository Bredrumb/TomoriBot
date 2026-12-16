import { expect, test } from "bun:test";
import { anonymous, canView, publicPreview, type Session } from "../../../apps/library/src/access";
import type { Persona } from "../../../apps/library/src/model";

const juno: Persona = {
  id: "juno",
  name: "Juno",
  creator: "Mirri",
  source: "TomoriBot",
  rating: "SFW",
  language: "English",
  downloads: 0,
  tags: ["Adventure"],
  summary: "A cartographer who maps the night sky.",
  greetings: ["Have you seen this constellation?"],
};

const signedIn: Session = { ...anonymous, contributor: juno.creator };
const confirmed: Session = { ...signedIn, confirmed: true };

test("each restricted rating requires sign-in, confirmation and its own opt-in", () => {
  expect(canView(juno, anonymous)).toBe(true);
  for (const rating of ["NSFW", "NSFL"] as const) {
    const person = { ...juno, rating };
    const allowed: Session = { ...confirmed, ratings: [rating] };
    expect(canView(person, anonymous)).toBe(false);
    expect(canView(person, { ...allowed, contributor: null })).toBe(false);
    expect(canView(person, { ...allowed, confirmed: false })).toBe(false);
    expect(canView(person, confirmed)).toBe(false);
    expect(canView(person, allowed)).toBe(true);
    expect(canView({ ...person, rating: rating === "NSFW" ? "NSFL" : "NSFW" }, allowed)).toBe(false);
    expect(canView(person, { ...confirmed, ratings: ["NSFW", "NSFL"] })).toBe(true);
  }
});

test("unpublished listings require both ownership and access to the rating", () => {
  const draft = { ...juno, unpublished: true };
  expect(canView(draft, anonymous)).toBe(false);
  expect(canView(draft, { ...signedIn, contributor: "Bau" })).toBe(false);
  expect(canView(draft, signedIn)).toBe(true);
  expect(canView({ ...draft, rating: "NSFW" }, confirmed)).toBe(false);
});

test("only public listings have a personalized link preview", () => {
  const origin = "https://library.example";
  const generic = publicPreview(undefined, origin);
  expect(generic).toBeNull();
  expect(publicPreview({ ...juno, unpublished: true }, origin)).toEqual(generic);
  expect(publicPreview({ ...juno, rating: "NSFW" }, origin)).toEqual(generic);
  expect(publicPreview({ ...juno, rating: "NSFL" }, origin)).toEqual(generic);
  expect(publicPreview(juno, origin)).toEqual({
    title: juno.name,
    description: juno.summary,
    image: `${origin}/portraits/${juno.id}.webp`,
  });
});
