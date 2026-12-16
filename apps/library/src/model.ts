export type Rating = "SFW" | "NSFW" | "NSFL";
export type RestrictedRating = Exclude<Rating, "SFW">;
export type Source = "TomoriBot" | "BotBooru";

export const demoCreator = "mirri";

export interface Persona {
  id: string;
  name: string;
  creator: string;
  source: Source;
  rating: Rating;
  language: string;
  downloads: number;
  tags: string[];
  summary: string;
  greetings: string[];
  aliases?: string;
  artwork?: string[];
  post?: number;
  curated?: boolean;
  unpublished?: boolean;
}

export function portrait(id: string) {
  return `/portraits/${encodeURIComponent(id)}.webp`;
}
